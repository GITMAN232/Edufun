import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { getAuthUserId } from "@convex-dev/auth/server";

// Helper to check admin access
async function requireAdmin(ctx: any) {
  const userId = await getAuthUserId(ctx);
  if (!userId) throw new Error("Not authenticated");

  const user = await ctx.db.get(userId);
  if (!user || user.role !== "admin") {
    throw new Error("Not authorized - admin only");
  }

  return userId;
}

// Get admin dashboard stats
export const getDashboardStats = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);

    const allItems = await ctx.db.query("items").collect();
    const allUsers = await ctx.db.query("users").collect();
    const allReports = await ctx.db.query("reports").collect();
    const allMessages = await ctx.db.query("messages").collect();

    const now = Date.now();
    const oneDayAgo = now - 24 * 60 * 60 * 1000;
    const oneWeekAgo = now - 7 * 24 * 60 * 60 * 1000;

    return {
      totalItems: allItems.length,
      totalUsers: allUsers.length,
      totalReports: allReports.length,
      totalMessages: allMessages.length,
      
      lostItems: allItems.filter((i) => i.status === "lost").length,
      foundItems: allItems.filter((i) => i.status === "found").length,
      returnedItems: allItems.filter((i) => i.status === "returned").length,
      
      pendingReports: allReports.filter((r) => r.status === "pending").length,
      flaggedItems: allItems.filter((i) => i.isFlagged).length,
      
      newItemsToday: allItems.filter((i) => i._creationTime > oneDayAgo).length,
      newUsersToday: allUsers.filter((u) => u._creationTime > oneDayAgo).length,
      
      newItemsThisWeek: allItems.filter((i) => i._creationTime > oneWeekAgo).length,
      newUsersThisWeek: allUsers.filter((u) => u._creationTime > oneWeekAgo).length,
      
      categoryBreakdown: allItems.reduce((acc, item) => {
        acc[item.category] = (acc[item.category] || 0) + 1;
        return acc;
      }, {} as Record<string, number>),
    };
  },
});

// Get all items (admin view with unapproved)
export const getAllItems = query({
  args: {
    status: v.optional(v.string()),
    approved: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);

    let items = await ctx.db.query("items").collect();

    if (args.status) {
      items = items.filter((i) => i.status === args.status);
    }

    if (args.approved !== undefined) {
      items = items.filter((i) => i.isApproved === args.approved);
    }

    const itemsWithUsers = await Promise.all(
      items.map(async (item) => {
        const user = await ctx.db.get(item.userId);
        return {
          ...item,
          user: user
            ? {
                _id: user._id,
                name: user.name,
                email: user.email,
              }
            : null,
        };
      })
    );

    return itemsWithUsers.sort((a, b) => b._creationTime - a._creationTime);
  },
});

// Get all users
export const getAllUsers = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);

    const users = await ctx.db.query("users").collect();
    return users.sort((a, b) => b._creationTime - a._creationTime);
  },
});

// Approve item
export const approveItem = mutation({
  args: { itemId: v.id("items") },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);

    await ctx.db.patch(args.itemId, {
      isApproved: true,
      isFlagged: false,
    });

    return args.itemId;
  },
});

// Delete item (admin)
export const deleteItem = mutation({
  args: { itemId: v.id("items") },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);

    // Delete related data
    const messages = await ctx.db
      .query("messages")
      .withIndex("by_item", (q) => q.eq("itemId", args.itemId))
      .collect();
    
    await Promise.all(messages.map((m) => ctx.db.delete(m._id)));

    const reports = await ctx.db
      .query("reports")
      .withIndex("by_item", (q) => q.eq("itemId", args.itemId))
      .collect();
    
    await Promise.all(reports.map((r) => ctx.db.delete(r._id)));

    const savedItems = await ctx.db
      .query("savedItems")
      .withIndex("by_item", (q) => q.eq("itemId", args.itemId))
      .collect();
    
    await Promise.all(savedItems.map((s) => ctx.db.delete(s._id)));

    // Delete the item
    await ctx.db.delete(args.itemId);
  },
});

// Update user role
export const updateUserRole = mutation({
  args: {
    userId: v.id("users"),
    role: v.union(v.literal("user"), v.literal("admin")),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);

    await ctx.db.patch(args.userId, {
      role: args.role,
    });

    return args.userId;
  },
});

// Ban user (delete account)
export const banUser = mutation({
  args: { userId: v.id("users") },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);

    // Delete user's items
    const userItems = await ctx.db
      .query("items")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .collect();

    for (const item of userItems) {
      // Delete related data for each item
      const messages = await ctx.db
        .query("messages")
        .withIndex("by_item", (q) => q.eq("itemId", item._id))
        .collect();
      await Promise.all(messages.map((m) => ctx.db.delete(m._id)));

      const reports = await ctx.db
        .query("reports")
        .withIndex("by_item", (q) => q.eq("itemId", item._id))
        .collect();
      await Promise.all(reports.map((r) => ctx.db.delete(r._id)));

      await ctx.db.delete(item._id);
    }

    // Delete user's messages
    const sentMessages = await ctx.db
      .query("messages")
      .withIndex("by_sender", (q) => q.eq("senderId", args.userId))
      .collect();
    await Promise.all(sentMessages.map((m) => ctx.db.delete(m._id)));

    const receivedMessages = await ctx.db
      .query("messages")
      .withIndex("by_receiver", (q) => q.eq("receiverId", args.userId))
      .collect();
    await Promise.all(receivedMessages.map((m) => ctx.db.delete(m._id)));

    // Delete user's reports
    const userReports = await ctx.db
      .query("reports")
      .withIndex("by_reporter", (q) => q.eq("reporterId", args.userId))
      .collect();
    await Promise.all(userReports.map((r) => ctx.db.delete(r._id)));

    // Delete the user
    await ctx.db.delete(args.userId);
  },
});

// Get contact submissions
export const getContactSubmissions = query({
  args: {
    status: v.optional(
      v.union(v.literal("new"), v.literal("read"), v.literal("replied"))
    ),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);

    let query = ctx.db.query("contactSubmissions");

    if (args.status) {
      query = query.withIndex("by_status", (q) => q.eq("status", args.status));
    }

    const submissions = await query.collect();
    return submissions.sort((a, b) => b._creationTime - a._creationTime);
  },
});

// Update contact submission status
export const updateContactStatus = mutation({
  args: {
    id: v.id("contactSubmissions"),
    status: v.union(v.literal("new"), v.literal("read"), v.literal("replied")),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);

    await ctx.db.patch(args.id, {
      status: args.status,
    });

    return args.id;
  },
});
