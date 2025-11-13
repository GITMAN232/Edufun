import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { getAuthUserId } from "@convex-dev/auth/server";

// Send a message
export const send = mutation({
  args: {
    itemId: v.id("items"),
    receiverId: v.id("users"),
    content: v.string(),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Not authenticated");

    const messageId = await ctx.db.insert("messages", {
      itemId: args.itemId,
      senderId: userId,
      receiverId: args.receiverId,
      content: args.content,
      read: false,
    });

    return messageId;
  },
});

// Get conversation for an item between two users
export const getConversation = query({
  args: {
    itemId: v.id("items"),
    otherUserId: v.id("users"),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];

    const messages = await ctx.db
      .query("messages")
      .withIndex("by_item", (q) => q.eq("itemId", args.itemId))
      .collect();

    // Filter messages between current user and other user
    const conversation = messages.filter(
      (msg) =>
        (msg.senderId === userId && msg.receiverId === args.otherUserId) ||
        (msg.senderId === args.otherUserId && msg.receiverId === userId)
    );

    // Fetch sender data
    const messagesWithSenders = await Promise.all(
      conversation.map(async (msg) => {
        const sender = await ctx.db.get(msg.senderId);
        return {
          ...msg,
          sender: sender
            ? {
                _id: sender._id,
                name: sender.name,
                image: sender.image,
              }
            : null,
        };
      })
    );

    return messagesWithSenders.sort((a, b) => a._creationTime - b._creationTime);
  },
});

// Get all conversations for current user
export const listConversations = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];

    // Get all messages where user is sender or receiver
    const sentMessages = await ctx.db
      .query("messages")
      .withIndex("by_sender", (q) => q.eq("senderId", userId))
      .collect();

    const receivedMessages = await ctx.db
      .query("messages")
      .withIndex("by_receiver", (q) => q.eq("receiverId", userId))
      .collect();

    const allMessages = [...sentMessages, ...receivedMessages];

    // Group by item and other user
    const conversationsMap = new Map<
      string,
      {
        itemId: string;
        otherUserId: string;
        lastMessage: string;
        lastMessageTime: number;
        unreadCount: number;
      }
    >();

    for (const msg of allMessages) {
      const otherUserId = msg.senderId === userId ? msg.receiverId : msg.senderId;
      const key = `${msg.itemId}-${otherUserId}`;

      const existing = conversationsMap.get(key);
      if (
        !existing ||
        msg._creationTime > existing.lastMessageTime
      ) {
        conversationsMap.set(key, {
          itemId: msg.itemId,
          otherUserId,
          lastMessage: msg.content,
          lastMessageTime: msg._creationTime,
          unreadCount:
            msg.receiverId === userId && !msg.read
              ? (existing?.unreadCount || 0) + 1
              : existing?.unreadCount || 0,
        });
      }
    }

    // Convert to array and fetch related data
    const conversations = await Promise.all(
      Array.from(conversationsMap.values()).map(async (conv) => {
        const item = await ctx.db.get(conv.itemId as any);
        const otherUser = await ctx.db.get(conv.otherUserId as any);

        return {
          ...conv,
          item: item
            ? {
                _id: item._id,
                title: item.title,
                imageUrl: item.imageUrl,
              }
            : null,
          otherUser: otherUser
            ? {
                _id: otherUser._id,
                name: otherUser.name,
                image: otherUser.image,
              }
            : null,
        };
      })
    );

    return conversations.sort((a, b) => b.lastMessageTime - a.lastMessageTime);
  },
});

// Mark messages as read
export const markAsRead = mutation({
  args: {
    itemId: v.id("items"),
    senderId: v.id("users"),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Not authenticated");

    const messages = await ctx.db
      .query("messages")
      .withIndex("by_item", (q) => q.eq("itemId", args.itemId))
      .filter((q) =>
        q.and(
          q.eq(q.field("senderId"), args.senderId),
          q.eq(q.field("receiverId"), userId),
          q.eq(q.field("read"), false)
        )
      )
      .collect();

    await Promise.all(
      messages.map((msg) => ctx.db.patch(msg._id, { read: true }))
    );
  },
});

// Get unread message count
export const getUnreadCount = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return 0;

    const unreadMessages = await ctx.db
      .query("messages")
      .withIndex("by_receiver", (q) => q.eq("receiverId", userId))
      .filter((q) => q.eq(q.field("read"), false))
      .collect();

    return unreadMessages.length;
  },
});
