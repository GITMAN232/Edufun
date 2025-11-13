import { authTables } from "@convex-dev/auth/server";
import { defineSchema, defineTable } from "convex/server";
import { Infer, v } from "convex/values";

// Glost & Found user roles
export const ROLES = {
  USER: "user",
  ADMIN: "admin",
} as const;

export const roleValidator = v.union(
  v.literal(ROLES.USER),
  v.literal(ROLES.ADMIN),
);
export type Role = Infer<typeof roleValidator>;

// Item status
export const ITEM_STATUS = {
  LOST: "lost",
  FOUND: "found",
  RETURNED: "returned",
} as const;

export const itemStatusValidator = v.union(
  v.literal(ITEM_STATUS.LOST),
  v.literal(ITEM_STATUS.FOUND),
  v.literal(ITEM_STATUS.RETURNED),
);
export type ItemStatus = Infer<typeof itemStatusValidator>;

// Categories
export const CATEGORIES = [
  "Electronics",
  "Clothing",
  "Documents",
  "Keys",
  "Bags",
  "Jewelry",
  "Pets",
  "Other",
] as const;

export const categoryValidator = v.union(
  v.literal("Electronics"),
  v.literal("Clothing"),
  v.literal("Documents"),
  v.literal("Keys"),
  v.literal("Bags"),
  v.literal("Jewelry"),
  v.literal("Pets"),
  v.literal("Other"),
);
export type Category = Infer<typeof categoryValidator>;

const schema = defineSchema(
  {
    // default auth tables using convex auth.
    ...authTables, // do not remove or modify

    // the users table is the default users table that is brought in by the authTables
    users: defineTable({
      name: v.optional(v.string()), // name of the user. do not remove
      image: v.optional(v.string()), // image of the user. do not remove
      email: v.optional(v.string()), // email of the user. do not remove
      emailVerificationTime: v.optional(v.number()), // email verification time. do not remove
      isAnonymous: v.optional(v.boolean()), // is the user anonymous. do not remove

      role: v.optional(roleValidator), // role of the user (user/admin)
      avatar: v.optional(v.string()), // avatar URL
      phoneNumber: v.optional(v.string()), // contact phone
      
      // Stats
      itemsPosted: v.optional(v.number()),
      itemsReturned: v.optional(v.number()),
    }).index("email", ["email"])
      .index("by_role", ["role"]),

    // Items table - core of the app
    items: defineTable({
      title: v.string(),
      description: v.string(),
      category: categoryValidator,
      status: itemStatusValidator,
      location: v.string(),
      imageUrl: v.optional(v.string()),
      userId: v.id("users"),
      contactPreference: v.union(v.literal("email"), v.literal("phone"), v.literal("both")),
      dateLostOrFound: v.number(), // timestamp
      
      // Additional details
      reward: v.optional(v.string()),
      additionalNotes: v.optional(v.string()),
      
      // Moderation
      isApproved: v.boolean(),
      isFlagged: v.boolean(),
    })
      .index("by_user", ["userId"])
      .index("by_status", ["status"])
      .index("by_category", ["category"])
      .index("by_approved", ["isApproved"])
      .index("by_status_and_approved", ["status", "isApproved"])
      .index("by_category_and_status", ["category", "status"]),

    // Messages table - for item inquiries
    messages: defineTable({
      itemId: v.id("items"),
      senderId: v.id("users"),
      receiverId: v.id("users"),
      content: v.string(),
      read: v.boolean(),
    })
      .index("by_item", ["itemId"])
      .index("by_sender", ["senderId"])
      .index("by_receiver", ["receiverId"])
      .index("by_item_and_users", ["itemId", "senderId", "receiverId"]),

    // Reports table - for flagging inappropriate content
    reports: defineTable({
      itemId: v.id("items"),
      reporterId: v.id("users"),
      reason: v.string(),
      status: v.union(v.literal("pending"), v.literal("reviewed"), v.literal("resolved")),
      adminNotes: v.optional(v.string()),
    })
      .index("by_item", ["itemId"])
      .index("by_reporter", ["reporterId"])
      .index("by_status", ["status"]),

    // Saved items - user bookmarks
    savedItems: defineTable({
      userId: v.id("users"),
      itemId: v.id("items"),
    })
      .index("by_user", ["userId"])
      .index("by_item", ["itemId"])
      .index("by_user_and_item", ["userId", "itemId"]),

    // Contact form submissions
    contactSubmissions: defineTable({
      name: v.string(),
      email: v.string(),
      subject: v.string(),
      message: v.string(),
      status: v.union(v.literal("new"), v.literal("read"), v.literal("replied")),
    })
      .index("by_status", ["status"]),
  },
  {
    schemaValidation: false,
  },
);

export default schema;