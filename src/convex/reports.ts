import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { getAuthUserId } from "@convex-dev/auth/server";

// Create a report
export const create = mutation({
  args: {
    itemId: v.id("items"),
    reason: v.string(),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Not authenticated");

    // Check if user already reported this item
    const existingReport = await ctx.db
      .query("reports")
      .withIndex("by_item", (q) => q.eq("itemId", args.itemId))
      .filter((q) => q.eq(q.field("reporterId"), userId))
      .first();

    if (existingReport) {
      throw new Error("You have already reported this item");
    }

    const reportId = await ctx.db.insert("reports", {
      itemId: args.itemId,
      reporterId: userId,
      reason: args.reason,
      status: "pending",
    });

    // Flag the item
    await ctx.db.patch(args.itemId, {
      isFlagged: true,
    });

    return reportId;
  },
});

// List all reports (admin only)
export const list = query({
  args: {
    status: v.optional(
      v.union(v.literal("pending"), v.literal("reviewed"), v.literal("resolved"))
    ),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Not authenticated");

    const user = await ctx.db.get(userId);
    if (!user || user.role !== "admin") {
      throw new Error("Not authorized - admin only");
    }

    let reportsQuery = ctx.db.query("reports");

    if (args.status) {
      reportsQuery = reportsQuery.withIndex("by_status", (q) =>
        q.eq("status", args.status)
      );
    }

    const reports = await reportsQuery.collect();

    // Fetch related data
    const reportsWithData = await Promise.all(
      reports.map(async (report) => {
        const item = await ctx.db.get(report.itemId);
        const reporter = await ctx.db.get(report.reporterId);

        return {
          ...report,
          item: item
            ? {
                _id: item._id,
                title: item.title,
                status: item.status,
              }
            : null,
          reporter: reporter
            ? {
                _id: reporter._id,
                name: reporter.name,
                email: reporter.email,
              }
            : null,
        };
      })
    );

    return reportsWithData.sort((a, b) => b._creationTime - a._creationTime);
  },
});

// Update report status (admin only)
export const updateStatus = mutation({
  args: {
    id: v.id("reports"),
    status: v.union(
      v.literal("pending"),
      v.literal("reviewed"),
      v.literal("resolved")
    ),
    adminNotes: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Not authenticated");

    const user = await ctx.db.get(userId);
    if (!user || user.role !== "admin") {
      throw new Error("Not authorized - admin only");
    }

    const { id, ...updates } = args;
    await ctx.db.patch(id, updates);

    // If resolved, unflag the item
    if (args.status === "resolved") {
      const report = await ctx.db.get(id);
      if (report) {
        await ctx.db.patch(report.itemId, {
          isFlagged: false,
        });
      }
    }

    return id;
  },
});

// Delete report (admin only)
export const remove = mutation({
  args: { id: v.id("reports") },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Not authenticated");

    const user = await ctx.db.get(userId);
    if (!user || user.role !== "admin") {
      throw new Error("Not authorized - admin only");
    }

    await ctx.db.delete(args.id);
  },
});
