import { v } from "convex/values";
import { mutation, query } from "./_generated/server";

async function requireOwner(ctx: any) {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) throw new Error("يجب تسجيل الدخول أولًا.");
  return identity.subject as string;
}

export const list = query({
  args: {},
  handler: async (ctx) => {
    const ownerId = await requireOwner(ctx);
    return await ctx.db
      .query("vents")
      .withIndex("by_owner_updated", (q) => q.eq("ownerId", ownerId))
      .order("desc")
      .collect();
  },
});

export const save = mutation({
  args: {
    clientId: v.string(),
    text: v.string(),
    createdAt: v.number(),
    updatedAt: v.number(),
  },
  handler: async (ctx, args) => {
    const ownerId = await requireOwner(ctx);
    const text = args.text.trim();
    if (!text) throw new Error("لا يمكن حفظ نص فارغ.");
    if (text.length > 20000) throw new Error("النص أطول من الحد المسموح.");
    const existing = await ctx.db
      .query("vents")
      .withIndex("by_owner_client", (q) =>
        q.eq("ownerId", ownerId).eq("clientId", args.clientId),
      )
      .unique();

    const values = {
      ownerId,
      clientId: args.clientId.slice(0, 128),
      text,
      createdAt: existing?.createdAt ?? args.createdAt,
      updatedAt: Math.max(args.updatedAt, Date.now()),
    };
    if (existing) {
      await ctx.db.patch(existing._id, values);
      return existing._id;
    }
    return await ctx.db.insert("vents", values);
  },
});

export const remove = mutation({
  args: { clientId: v.string() },
  handler: async (ctx, args) => {
    const ownerId = await requireOwner(ctx);
    const existing = await ctx.db
      .query("vents")
      .withIndex("by_owner_client", (q) =>
        q.eq("ownerId", ownerId).eq("clientId", args.clientId),
      )
      .unique();
    if (existing) await ctx.db.delete(existing._id);
  },
});

export const clear = mutation({
  args: {},
  handler: async (ctx) => {
    const ownerId = await requireOwner(ctx);
    const records = await ctx.db
      .query("vents")
      .withIndex("by_owner_updated", (q) => q.eq("ownerId", ownerId))
      .collect();
    for (const record of records) await ctx.db.delete(record._id);
    return records.length;
  },
});
