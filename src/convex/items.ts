import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { getAuthUserId } from "@convex-dev/auth/server";
import { ITEM_STATUS, categoryValidator, itemStatusValidator } from "./schema";

// List items with filters
export const list = query({
  args: {
    status: v.optional(itemStatusValidator),
    category: v.optional(categoryValidator),
    searchQuery: v.optional(v.string()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    let itemsQuery = ctx.db.query("items");

    // Filter by status
    if (args.status) {
      itemsQuery = itemsQuery.withIndex("by_status_and_approved", (q) =>
        q.eq("status", args.status).eq("isApproved", true)
      );
    } else {
      itemsQuery = itemsQuery.withIndex("by_approved", (q) =>
        q.eq("isApproved", true)
      );
    }

    let items = await itemsQuery.collect();

    // Filter by category
    if (args.category) {
      items = items.filter((item) => item.category === args.category);
    }

    // Filter by search query
    if (args.searchQuery) {
      const query = args.searchQuery.toLowerCase();
      items = items.filter(
        (item) =>
          item.title.toLowerCase().includes(query) ||
          item.description.toLowerCase().includes(query) ||
          item.location.toLowerCase().includes(query)
      );
    }

    // Sort by creation time (newest first)
    items.sort((a, b) => b._creationTime - a._creationTime);

    // Apply limit
    if (args.limit) {
      items = items.slice(0, args.limit);
    }

    // Fetch user data for each item
    const itemsWithUsers = await Promise.all(
      items.map(async (item) => {
        const user = await ctx.db.get(item.userId);
        return {
          ...item,
          user: user
            ? {
                _id: user._id,
                name: user.name,
                image: user.image,
                email: user.email,
              }
            : null,
        };
      })
    );

    return itemsWithUsers;
  },
});

// Get single item by ID
export const get = query({
  args: { id: v.id("items") },
  handler: async (ctx, args) => {
    const item = await ctx.db.get(args.id);
    if (!item) return null;

    const user = await ctx.db.get(item.userId);
    return {
      ...item,
      user: user
        ? {
            _id: user._id,
            name: user.name,
            image: user.image,
            email: user.email,
            phoneNumber: user.phoneNumber,
          }
        : null,
    };
  },
});

// Get user's items
export const getUserItems = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];

    const items = await ctx.db
      .query("items")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();

    return items.sort((a, b) => b._creationTime - a._creationTime);
  },
});

// Create new item
export const create = mutation({
  args: {
    title: v.string(),
    description: v.string(),
    category: categoryValidator,
    status: itemStatusValidator,
    location: v.string(),
    imageUrl: v.optional(v.string()),
    contactPreference: v.union(
      v.literal("email"),
      v.literal("phone"),
      v.literal("both")
    ),
    dateLostOrFound: v.number(),
    reward: v.optional(v.string()),
    additionalNotes: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Not authenticated");

    const itemId = await ctx.db.insert("items", {
      ...args,
      userId,
      isApproved: true, // Auto-approve for now, can add moderation later
      isFlagged: false,
    });

    // Update user stats
    const user = await ctx.db.get(userId);
    if (user) {
      await ctx.db.patch(userId, {
        itemsPosted: (user.itemsPosted || 0) + 1,
      });
    }

    return itemId;
  },
});

// Update item
export const update = mutation({
  args: {
    id: v.id("items"),
    title: v.optional(v.string()),
    description: v.optional(v.string()),
    category: v.optional(categoryValidator),
    status: v.optional(itemStatusValidator),
    location: v.optional(v.string()),
    imageUrl: v.optional(v.string()),
    contactPreference: v.optional(
      v.union(v.literal("email"), v.literal("phone"), v.literal("both"))
    ),
    dateLostOrFound: v.optional(v.number()),
    reward: v.optional(v.string()),
    additionalNotes: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Not authenticated");

    const item = await ctx.db.get(args.id);
    if (!item) throw new Error("Item not found");
    if (item.userId !== userId) throw new Error("Not authorized");

    const { id, ...updates } = args;
    await ctx.db.patch(id, updates);
    return id;
  },
});

// Delete item
export const remove = mutation({
  args: { id: v.id("items") },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Not authenticated");

    const item = await ctx.db.get(args.id);
    if (!item) throw new Error("Item not found");
    if (item.userId !== userId) throw new Error("Not authorized");

    await ctx.db.delete(args.id);
    
    // Update user stats
    const user = await ctx.db.get(userId);
    if (user && user.itemsPosted && user.itemsPosted > 0) {
      await ctx.db.patch(userId, {
        itemsPosted: user.itemsPosted - 1,
      });
    }
  },
});

// Mark item as returned
export const markReturned = mutation({
  args: { id: v.id("items") },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Not authenticated");

    const item = await ctx.db.get(args.id);
    if (!item) throw new Error("Item not found");
    if (item.userId !== userId) throw new Error("Not authorized");

    await ctx.db.patch(args.id, {
      status: ITEM_STATUS.RETURNED,
    });

    // Update user stats
    const user = await ctx.db.get(userId);
    if (user) {
      await ctx.db.patch(userId, {
        itemsReturned: (user.itemsReturned || 0) + 1,
      });
    }

    return args.id;
  },
});

// Get stats for homepage
export const getStats = query({
  args: {},
  handler: async (ctx) => {
    const allItems = await ctx.db.query("items").collect();
    
    const lostItems = allItems.filter((item) => item.status === ITEM_STATUS.LOST && item.isApproved);
    const foundItems = allItems.filter((item) => item.status === ITEM_STATUS.FOUND && item.isApproved);
    const returnedItems = allItems.filter((item) => item.status === ITEM_STATUS.RETURNED);

    return {
      totalLost: lostItems.length,
      totalFound: foundItems.length,
      totalReturned: returnedItems.length,
      totalItems: allItems.length,
    };
  },
});

// Save/bookmark item
export const saveItem = mutation({
  args: { itemId: v.id("items") },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Not authenticated");

    // Check if already saved
    const existing = await ctx.db
      .query("savedItems")
      .withIndex("by_user_and_item", (q) =>
        q.eq("userId", userId).eq("itemId", args.itemId)
      )
      .first();

    if (existing) {
      // Unsave
      await ctx.db.delete(existing._id);
      return { saved: false };
    } else {
      // Save
      await ctx.db.insert("savedItems", {
        userId,
        itemId: args.itemId,
      });
      return { saved: true };
    }
  },
});

// Get saved items
export const getSavedItems = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];

    const savedItems = await ctx.db
      .query("savedItems")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();

    const items = await Promise.all(
      savedItems.map(async (saved) => {
        const item = await ctx.db.get(saved.itemId);
        if (!item) return null;
        
        const user = await ctx.db.get(item.userId);
        return {
          ...item,
          user: user
            ? {
                _id: user._id,
                name: user.name,
                image: user.image,
              }
            : null,
        };
      })
    );

    return items.filter((item) => item !== null);
  },
});

// Check if item is saved by current user
export const isSaved = query({
  args: { itemId: v.id("items") },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return false;

    const saved = await ctx.db
      .query("savedItems")
      .withIndex("by_user_and_item", (q) =>
        q.eq("userId", userId).eq("itemId", args.itemId)
      )
      .first();

    return !!saved;
  },
});
