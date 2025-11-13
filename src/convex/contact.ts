import { v } from "convex/values";
import { mutation } from "./_generated/server";

// Submit contact form
export const submit = mutation({
  args: {
    name: v.string(),
    email: v.string(),
    subject: v.string(),
    message: v.string(),
  },
  handler: async (ctx, args) => {
    const submissionId = await ctx.db.insert("contactSubmissions", {
      ...args,
      status: "new",
    });

    return submissionId;
  },
});
