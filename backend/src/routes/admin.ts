import { Router } from "express";
import mongoose from "mongoose";
import { z } from "zod";
import { requireAdmin, requireAuth, type AuthedRequest } from "../middleware/auth.js";
import { getOrCreateStats } from "../models/Stats.js";
import { Tip } from "../models/Tip.js";
import { User } from "../models/User.js";
import {
  PRODUCTS,
  SLIP_PRODUCT_IDS,
  VIP_PRODUCT,
  getProducts,
  loadProductPrices,
  updateProductPrices,
} from "../products.js";
import { config } from "../config.js";
import { Payment } from "../models/Payment.js";
import { Payout } from "../models/Payout.js";
import { fulfillVipPayment } from "../services/vip.js";
import { codeExpiry, generateUniqueRevealCode, maskPhone } from "../services/codes.js";
import { formatPhoneForMoolre, sendMoolreSms } from "../services/sms.js";
import { Broadcast } from "../models/Broadcast.js";
import { randomUUID } from "node:crypto";
import { HttpError } from "../utils/httpError.js";

export const adminRouter = Router();


adminRouter.use(requireAuth, requireAdmin);

function serializeAdminTip(tip: {
  _id: { toString(): string };
  kickoffAt: Date;
  league: string;
  homeTeam: string;
  awayTeam: string;
  prediction: string;
  odds: number;
  status: string;
  product?: string;
  isVip: boolean;
  bookingCode?: string;
}) {
  return {
    id: tip._id.toString(),
    kickoffAt: tip.kickoffAt,
    league: tip.league,
    homeTeam: tip.homeTeam,
    awayTeam: tip.awayTeam,
    prediction: tip.prediction,
    odds: tip.odds,
    status: tip.status,
    product: tip.product || "odds10",
    isVip: tip.isVip,
    bookingCode: tip.bookingCode || "",
  };
}

const tipSchema = z.object({
  kickoffAt: z.string().datetime({ offset: true }).or(z.string().min(8)),
  league: z.string().trim().min(2).max(80),
  homeTeam: z.string().trim().min(1).max(80),
  awayTeam: z.string().trim().min(1).max(80),
  prediction: z.string().trim().min(1).max(80),
  odds: z.coerce.number().min(1).max(1000),
  status: z.enum(["pending", "won", "lost"]).optional(),
  product: z.enum(SLIP_PRODUCT_IDS).optional(),
  isVip: z.boolean().optional(),
  bookingCode: z.string().trim().max(80).optional(),
});

const tipPatchSchema = tipSchema.partial();

function utcDayRange(date: Date): { from: Date; to: Date } {
  const from = new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), 0, 0, 0, 0)
  );
  const to = new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), 23, 59, 59, 999)
  );
  return { from, to };
}

adminRouter.get("/tips", async (_req, res, next) => {
  try {
    const [tips, products] = await Promise.all([
      Tip.find().sort({ kickoffAt: -1 }).limit(300),
      loadProductPrices(),
    ]);
    res.json({
      products,
      tips: tips.map(serializeAdminTip),
    });
  } catch (err) {
    next(err);
  }
});

adminRouter.post("/tips", async (req, res, next) => {
  try {
    const body = tipSchema.parse(req.body);
    const kickoffAt = new Date(body.kickoffAt);
    const product = body.product ?? "odds10";
    const { from, to } = utcDayRange(kickoffAt);
    const sibling = await Tip.findOne({
      product,
      kickoffAt: { $gte: from, $lte: to },
      bookingCode: { $nin: ["", null] },
    }).sort({ kickoffAt: 1 });
    const tip = await Tip.create({
      ...body,
      kickoffAt,
      status: body.status ?? "pending",
      product,
      isVip: body.isVip ?? true,
      bookingCode: body.bookingCode || sibling?.bookingCode || "",
    });
    res.status(201).json({ id: tip._id.toString(), product: tip.product });
  } catch (err) {
    next(err);
  }
});

const bulkTipsSchema = z.object({
  tips: z.array(tipSchema).min(1).max(200),
  bookingCode: z.string().trim().max(80).optional(),
});

adminRouter.post("/tips/bulk", async (req, res, next) => {
  try {
    const { tips: rawTips, bookingCode } = bulkTipsSchema.parse(req.body);
    const docs = rawTips.map((item) => {
      const kickoffAt = new Date(item.kickoffAt);
      const product = item.product ?? "odds10";
      return {
        ...item,
        kickoffAt,
        status: item.status ?? "pending",
        product,
        isVip: item.isVip ?? true,
        bookingCode: item.bookingCode || bookingCode || "",
      };
    });

    const created = await Tip.insertMany(docs);

    if (bookingCode && docs.length > 0) {
      const first = docs[0];
      const { from, to } = utcDayRange(first.kickoffAt);
      await Tip.updateMany(
        { product: first.product, kickoffAt: { $gte: from, $lte: to } },
        { $set: { bookingCode } }
      );
    }

    res.status(201).json({
      count: created.length,
      tips: created.map(serializeAdminTip),
    });
  } catch (err) {
    next(err);
  }
});

adminRouter.patch("/boards/booking", async (req, res, next) => {
  try {
    const body = z
      .object({
        product: z.enum(SLIP_PRODUCT_IDS),
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        bookingCode: z.string().trim().max(80),
      })
      .parse(req.body);
    const { from, to } = utcDayRange(new Date(`${body.date}T12:00:00.000Z`));
    const result = await Tip.updateMany(
      { product: body.product, kickoffAt: { $gte: from, $lte: to } },
      { $set: { bookingCode: body.bookingCode } }
    );
    res.json({ updated: result.modifiedCount, bookingCode: body.bookingCode });
  } catch (err) {
    next(err);
  }
});

adminRouter.patch("/tips/:id", async (req, res, next) => {
  try {
    const body = tipPatchSchema.parse(req.body);
    const update: Record<string, unknown> = { ...body };
    if (body.kickoffAt) update.kickoffAt = new Date(body.kickoffAt);
    const tip = await Tip.findByIdAndUpdate(req.params.id, update, { new: true });
    if (!tip) throw new HttpError(404, "Tip not found");
    res.json(serializeAdminTip(tip));
  } catch (err) {
    next(err);
  }
});

adminRouter.delete("/tips", async (req, res, next) => {
  try {
    const product = req.query.product ? String(req.query.product) : undefined;
    const filter = product && product !== "all" ? { product } : {};
    const result = await Tip.deleteMany(filter);
    res.json({ deletedCount: result.deletedCount });
  } catch (err) {
    next(err);
  }
});

adminRouter.delete("/tips/:id", async (req, res, next) => {
  try {
    const tip = await Tip.findByIdAndDelete(req.params.id);
    if (!tip) throw new HttpError(404, "Tip not found");
    res.json({ deleted: true });
  } catch (err) {
    next(err);
  }
});

adminRouter.get("/users", async (req: AuthedRequest, res, next) => {
  try {
    const q = String(req.query.q ?? "").trim();
    const filter = q
      ? {
          $or: [
            { name: { $regex: q, $options: "i" } },
            { email: { $regex: q, $options: "i" } },
          ],
        }
      : {};
    const users = await User.find(filter).sort({ createdAt: -1 }).limit(200);
    res.json({
      users: users.map((user) => ({
        id: user._id.toString(),
        name: user.name,
        email: user.email,
        role: user.role,
        isVip: user.isVip,
        entitlements: user.entitlements ?? [],
        vipExpiresAt: user.vipExpiresAt,
        createdAt: user.createdAt,
      })),
    });
  } catch (err) {
    next(err);
  }
});

const vipSchema = z.object({
  grant: z.boolean(),
  days: z.number().int().min(1).max(365).optional(),
});

adminRouter.patch("/users/:id/vip", async (req, res, next) => {
  try {
    const { grant } = vipSchema.parse(req.body);
    const user = await User.findById(req.params.id);
    if (!user) throw new HttpError(404, "User not found");
    if (user.role === "admin") {
      throw new HttpError(400, "Admin accounts already have full access");
    }

    if (grant) {
      user.isVip = true;
      user.vipExpiresAt = null;
    } else {
      user.isVip = false;
      user.vipExpiresAt = null;
    }
    await user.save();
    res.json({
      id: user._id.toString(),
      isVip: user.isVip,
      vipExpiresAt: user.vipExpiresAt,
    });
  } catch (err) {
    next(err);
  }
});

const statsSchema = z.object({
  winRate: z.number().min(0).max(100).optional(),
  monthlyTips: z.number().int().min(0).optional(),
  vipMembers: z.number().int().min(0).optional(),
  telegramCount: z.number().int().min(0).optional(),
  telegramUrl: z.string().url().optional(),
  vipPriceGhs: z.number().min(1).optional(),
});

adminRouter.get("/stats", async (_req, res, next) => {
  try {
    const stats = await getOrCreateStats();
    res.json(stats);
  } catch (err) {
    next(err);
  }
});

adminRouter.put("/stats", async (req, res, next) => {
  try {
    const body = statsSchema.parse(req.body);
    const stats = await getOrCreateStats();
    Object.assign(stats, body);
    if (typeof body.vipPriceGhs === "number") {
      await updateProductPrices([{ id: "vip", priceGhs: body.vipPriceGhs }]);
    }
    await stats.save();
    const products = await loadProductPrices();
    const vip = products.find((p) => p.id === "vip");
    res.json({
      winRate: stats.winRate,
      monthlyTips: stats.monthlyTips,
      vipMembers: stats.vipMembers,
      telegramCount: stats.telegramCount,
      telegramUrl: stats.telegramUrl,
      vipPriceGhs: vip?.priceGhs ?? stats.vipPriceGhs,
    });
  } catch (err) {
    next(err);
  }
});

const pricesSchema = z.object({
  prices: z.array(
    z.object({
      id: z.string(),
      priceGhs: z.number().min(1),
      priceNgn: z.number().min(1),
      label: z.string().optional(),
    })
  ),
});

adminRouter.get("/prices", async (_req, res, next) => {
  try {
    const products = await loadProductPrices();
    res.json({ products });
  } catch (err) {
    next(err);
  }
});

adminRouter.put("/prices", async (req, res, next) => {
  try {
    const { prices } = pricesSchema.parse(req.body);
    const updated = await updateProductPrices(prices);
    res.json({ products: updated });
  } catch (err) {
    next(err);
  }
});

function computeRevenueBucket(
  payments: Array<{ amount: number; currency?: string }>,
  ghsToNgn: number
) {
  let grossGhs = 0;
  let grossNgn = 0;
  for (const p of payments) {
    if ((p.currency || "GHS").toUpperCase() === "NGN") {
      grossNgn += p.amount;
    } else {
      grossGhs += p.amount;
    }
  }

  // 60% His Split (Admin / Tipster), 40% My Split (Developer / Partner)
  const hisGhs = Math.round(grossGhs * 0.6 * 100) / 100;
  const myGhs = Math.round(grossGhs * 0.4 * 100) / 100;
  const hisNgn = Math.round(grossNgn * 0.6 * 100) / 100;
  const myNgn = Math.round(grossNgn * 0.4 * 100) / 100;

  const combinedGhs =
    Math.round((grossGhs + grossNgn / (ghsToNgn || 114)) * 100) / 100;
  const combinedHisGhs = Math.round(combinedGhs * 0.6 * 100) / 100;
  const combinedMyGhs = Math.round(combinedGhs * 0.4 * 100) / 100;

  return {
    grossGhs: Math.round(grossGhs * 100) / 100,
    grossNgn: Math.round(grossNgn * 100) / 100,
    combinedGhs,
    hisGhs,
    myGhs,
    hisNgn,
    myNgn,
    combinedHisGhs,
    combinedMyGhs,
    count: payments.length,
  };
}

/** Parse a "YYYY-MM-DD" string into a local-time Date at start (or end) of that day. */
function parseDayParam(value: unknown, endOfDay = false): Date | null {
  const s = typeof value === "string" ? value.trim() : "";
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return null;
  const d = endOfDay
    ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 23, 59, 59, 999)
    : new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 0, 0, 0, 0);
  return isNaN(d.getTime()) ? null : d;
}

adminRouter.get("/payments/analytics", async (req, res, next) => {
  try {
    const ghsToNgn = config.ghsToNgn || 114;
    const now = new Date();

    let customFrom = parseDayParam(req.query.from);
    let customTo = parseDayParam(req.query.to, true);
    if (customFrom && !customTo) customTo = parseDayParam(req.query.from, true);
    if (customTo && !customFrom) customFrom = parseDayParam(req.query.to);
    if (customFrom && customTo && customFrom > customTo) {
      const swapFrom = parseDayParam(req.query.to);
      const swapTo = parseDayParam(req.query.from, true);
      customFrom = swapFrom;
      customTo = swapTo;
    }

    const startOfDay = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate(),
      0,
      0,
      0,
      0
    );
    const dayOfWeek = now.getDay();
    const diffToMonday = (dayOfWeek === 0 ? -6 : 1) - dayOfWeek;
    const startOfWeek = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() + diffToMonday,
      0,
      0,
      0,
      0
    );
    const startOfMonth = new Date(
      now.getFullYear(),
      now.getMonth(),
      1,
      0,
      0,
      0,
      0
    );

    const [allPaid, statusCounts, allProducts] = await Promise.all([
      // Complimentary admin VIP codes (provider "admin") are not sales
      Payment.find({ status: "paid", provider: { $ne: "admin" } }),
      Payment.aggregate([
        { $match: { provider: { $ne: "admin" } } },
        {
          $group: {
            _id: "$status",
            count: { $sum: 1 },
            totalGhs: {
              $sum: {
                $cond: [{ $eq: ["$currency", "GHS"] }, "$amount", 0],
              },
            },
            totalNgn: {
              $sum: {
                $cond: [{ $eq: ["$currency", "NGN"] }, "$amount", 0],
              },
            },
          },
        },
      ]),
      loadProductPrices(),
    ]);

    const dayPaid = allPaid.filter(
      (p) => p.createdAt && new Date(p.createdAt) >= startOfDay
    );
    const weekPaid = allPaid.filter(
      (p) => p.createdAt && new Date(p.createdAt) >= startOfWeek
    );
    const monthPaid = allPaid.filter(
      (p) => p.createdAt && new Date(p.createdAt) >= startOfMonth
    );

    const startOfYesterday = new Date(startOfDay);
    startOfYesterday.setDate(startOfYesterday.getDate() - 1);
    const yesterdayPaid = allPaid.filter((p) => {
      if (!p.createdAt) return false;
      const t = new Date(p.createdAt);
      return t >= startOfYesterday && t < startOfDay;
    });

    const day = computeRevenueBucket(dayPaid, ghsToNgn);
    const yesterday = computeRevenueBucket(yesterdayPaid, ghsToNgn);
    const custom =
      customFrom && customTo
        ? {
            ...computeRevenueBucket(
              allPaid.filter((p) => {
                if (!p.createdAt) return false;
                const t = new Date(p.createdAt);
                return t >= customFrom! && t <= customTo!;
              }),
              ghsToNgn
            ),
            from: customFrom.toISOString(),
            to: customTo.toISOString(),
          }
        : null;
    const week = computeRevenueBucket(weekPaid, ghsToNgn);
    const month = computeRevenueBucket(monthPaid, ghsToNgn);
    const allTime = computeRevenueBucket(allPaid, ghsToNgn);

    let paidCount = 0;
    let pendingCount = 0;
    let proofSubmittedCount = 0;
    let failedCount = 0;
    let totalCount = 0;
    for (const s of statusCounts) {
      if (s._id === "paid") paidCount = s.count;
      else if (s._id === "pending") pendingCount = s.count;
      else if (s._id === "proof_submitted") proofSubmittedCount = s.count;
      else if (s._id === "failed") failedCount = s.count;
      totalCount += s.count;
    }
    const successRate =
      totalCount > 0 ? Math.round((paidCount / totalCount) * 1000) / 10 : 0;

    const productMap = new Map<
      string,
      { grossGhs: number; grossNgn: number; count: number }
    >();
    for (const p of allPaid) {
      const prod = p.product || "vip";
      const existing = productMap.get(prod) || {
        grossGhs: 0,
        grossNgn: 0,
        count: 0,
      };
      if ((p.currency || "GHS").toUpperCase() === "NGN") {
        existing.grossNgn += p.amount;
      } else {
        existing.grossGhs += p.amount;
      }
      existing.count += 1;
      productMap.set(prod, existing);
    }

    const byProduct = allProducts.map((p) => {
      const data = productMap.get(p.id) || {
        grossGhs: 0,
        grossNgn: 0,
        count: 0,
      };
      const hisGhs = Math.round(data.grossGhs * 0.6 * 100) / 100;
      const myGhs = Math.round(data.grossGhs * 0.4 * 100) / 100;
      const hisNgn = Math.round(data.grossNgn * 0.6 * 100) / 100;
      const myNgn = Math.round(data.grossNgn * 0.4 * 100) / 100;
      return {
        id: p.id,
        label: p.label,
        priceGhs: p.priceGhs,
        priceNgn: p.priceNgn,
        count: data.count,
        grossGhs: data.grossGhs,
        grossNgn: data.grossNgn,
        hisGhs,
        myGhs,
        hisNgn,
        myNgn,
      };
    });

    const recentTrend: Array<{
      date: string;
      label: string;
      grossGhs: number;
      grossNgn: number;
      hisGhs: number;
      myGhs: number;
      count: number;
    }> = [];

    for (let i = 6; i >= 0; i--) {
      const d = new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate() - i,
        0,
        0,
        0,
        0
      );
      const endD = new Date(d);
      endD.setHours(23, 59, 59, 999);
      const inDay = allPaid.filter((p) => {
        if (!p.createdAt) return false;
        const pt = new Date(p.createdAt).getTime();
        return pt >= d.getTime() && pt <= endD.getTime();
      });
      const bucket = computeRevenueBucket(inDay, ghsToNgn);
      const dateStr = d.toISOString().slice(0, 10);
      const label = d.toLocaleDateString("en-US", {
        weekday: "short",
        month: "short",
        day: "numeric",
      });
      recentTrend.push({
        date: dateStr,
        label,
        grossGhs: bucket.grossGhs,
        grossNgn: bucket.grossNgn,
        hisGhs: bucket.hisGhs,
        myGhs: bucket.myGhs,
        count: bucket.count,
      });
    }

    res.json({
      analytics: {
        split: { hisPercent: 60, myPercent: 40 },
        ghsToNgn,
        day,
        yesterday,
        week,
        month,
        allTime,
        custom,
        statusCounts: {
          paid: paidCount,
          pending: pendingCount,
          proofSubmitted: proofSubmittedCount,
          failed: failedCount,
          total: totalCount,
          successRate,
        },
        byProduct,
        recentTrend,
      },
    });
  } catch (err) {
    next(err);
  }
});

adminRouter.get("/payments", async (req, res, next) => {
  try {
    const page = Math.max(1, parseInt(String(req.query.page || "1"), 10) || 1);
    const limit = Math.min(
      100,
      Math.max(1, parseInt(String(req.query.limit || "20"), 10) || 20)
    );
    const status = String(req.query.status || "all");
    const product = String(req.query.product || "all");
    const currency = String(req.query.currency || "all");
    const search = String(req.query.search || "").trim();

    const query: Record<string, unknown> = {};
    if (status !== "all") query.status = status;
    if (product !== "all") query.product = product;
    if (currency !== "all") query.currency = currency;

    const fromDate = parseDayParam(req.query.from);
    const toDate = parseDayParam(req.query.to, true);
    if (fromDate || toDate) {
      const range: Record<string, Date> = {};
      if (fromDate) range.$gte = fromDate;
      if (toDate) range.$lte = toDate;
      query.createdAt = range;
    }

    if (search) {
      const matchedUsers = await User.find({
        $or: [
          { name: { $regex: search, $options: "i" } },
          { email: { $regex: search, $options: "i" } },
          { phone: { $regex: search, $options: "i" } },
        ],
      }).select("_id");
      const userIds = matchedUsers.map((u) => u._id);

      query.$or = [
        { externalRef: { $regex: search, $options: "i" } },
        { phone: { $regex: search, $options: "i" } },
        { userId: { $in: userIds } },
      ];
    }

    const [total, payments] = await Promise.all([
      Payment.countDocuments(query),
      Payment.find(query)
        .populate("userId", "name email phone")
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit),
    ]);

    const serialized = await Promise.all(
      payments.map(async (p) => {
        let code = p.revealCode || "";
        if (p.status === "paid" && !code) {
          try {
            code = await generateUniqueRevealCode(p.product || "vip");
            p.revealCode = code;
            await Payment.updateOne({ _id: p._id }, { $set: { revealCode: code } });
          } catch {
            // ignore
          }
        }
        const userDoc = p.userId as unknown as {
          _id?: unknown;
          name?: string;
          email?: string;
          phone?: string;
        } | null;
        const amount = p.amount || 0;
        return {
          id: p._id.toString(),
          externalRef: p.externalRef,
          product: p.product || "vip",
          amount,
          currency: p.currency || "GHS",
          provider: p.provider || "moolre",
          status: p.status,
          phone: p.phone,
          proofImage: p.proofImage || "",
          proofNote: p.proofNote || "",
          proofSubmittedAt: p.proofSubmittedAt || null,
          revealCode: code,
          smsSent: p.smsSent,
          slipViewed: p.slipViewed,
          createdAt: p.createdAt,
          updatedAt: p.updatedAt,
          hisShare: Math.round(amount * 0.6 * 100) / 100,
          myShare: Math.round(amount * 0.4 * 100) / 100,
          customer: userDoc
            ? {
                id: userDoc._id?.toString() || "",
                name: userDoc.name || "",
                email: userDoc.email || "",
                phone: userDoc.phone || p.phone || "",
              }
            : {
                id: "",
                name: "Buyer",
                email: "",
                phone: p.phone || "",
              },
        };
      })
    );


    res.json({
      payments: serialized,
      pagination: {
        page,
        limit,
        total,
        pages: Math.max(1, Math.ceil(total / limit)),
      },
    });
  } catch (err) {
    next(err);
  }
});

adminRouter.patch("/payments/:id/mark-paid", async (req, res, next) => {
  try {
    const payment = await Payment.findById(req.params.id);
    if (!payment) throw new HttpError(404, "Payment not found");
    if (payment.status === "paid") {
      return res.json({
        payment,
        message: "Payment was already marked as paid",
      });
    }

    const fulfilled = await fulfillVipPayment(payment.externalRef);
    const updated = await Payment.findById(payment._id).populate(
      "userId",
      "name email phone"
    );
    res.json({
      payment: updated,
      fulfilled,
      message: "Payment approved, access granted, and odds SMS dispatched.",
    });
  } catch (err) {
    next(err);
  }
});

adminRouter.patch("/payments/:id/approve", async (req, res, next) => {
  try {
    const payment = await Payment.findById(req.params.id);
    if (!payment) throw new HttpError(404, "Payment not found");
    if (payment.status === "paid") {
      return res.json({
        payment,
        message: "Payment was already approved and paid",
      });
    }

    const fulfilled = await fulfillVipPayment(payment.externalRef);
    const updated = await Payment.findById(payment._id).populate(
      "userId",
      "name email phone"
    );
    res.json({
      payment: updated,
      fulfilled,
      message: "Payment approved, odds activated, and SMS sent to user.",
    });
  } catch (err) {
    next(err);
  }
});

adminRouter.patch("/payments/:id/reject", async (req, res, next) => {
  try {
    const payment = await Payment.findById(req.params.id);
    if (!payment) throw new HttpError(404, "Payment not found");
    payment.status = "failed";
    await payment.save();
    const updated = await Payment.findById(payment._id).populate(
      "userId",
      "name email phone"
    );
    res.json({
      payment: updated,
      message: "Payment rejected and marked as failed.",
    });
  } catch (err) {
    next(err);
  }
});

adminRouter.delete("/payments", async (_req, res, next) => {
  try {
    // Only remove demo rows created by "Seed Demo Data" (externalRef "TEST-...").
    // Real payments (se_/ng_ refs) and customer accounts are never touched.
    const result = await Payment.deleteMany({ externalRef: { $regex: "^TEST-" } });
    res.json({
      message:
        result.deletedCount > 0
          ? `Cleared ${result.deletedCount} demo transaction${result.deletedCount === 1 ? "" : "s"}. Real payments were not touched.`
          : "No demo transactions to clear. Real payments were not touched.",
      deletedPayments: result.deletedCount,
    });
  } catch (err) {
    next(err);
  }
});

adminRouter.post("/payments/seed-test", async (_req, res, next) => {
  try {
    const adminUser = await User.findOne({ role: "admin" });
    if (!adminUser) throw new HttpError(400, "Admin user not found");

    const now = Date.now();
    const samplePayments = [
      {
        userId: adminUser._id,
        externalRef: `TEST-VIP-${now}-1`,
        product: "vip",
        amount: 52,
        currency: "GHS",
        provider: "moolre",
        status: "paid",
        phone: "0244123456",
        revealCode: `VIP-${Math.floor(100000 + Math.random() * 900000)}`,
        codeType: "vip",
        createdAt: new Date(),
      },
      {
        userId: adminUser._id,
        externalRef: `TEST-ODDS10-${now}-2`,
        product: "odds10",
        amount: 25,
        currency: "GHS",
        provider: "moolre",
        status: "paid",
        phone: "0555987654",
        revealCode: `OD10-${Math.floor(100000 + Math.random() * 900000)}`,
        codeType: "single",
        createdAt: new Date(now - 3600 * 1000 * 2),
      },
      {
        userId: adminUser._id,
        externalRef: `TEST-ODDS50-${now}-3`,
        product: "odds50",
        amount: 75,
        currency: "GHS",
        provider: "moolre",
        status: "paid",
        phone: "0201122334",
        revealCode: `OD50-${Math.floor(100000 + Math.random() * 900000)}`,
        codeType: "single",
        createdAt: new Date(now - 3600 * 1000 * 4),
      },
      {
        userId: adminUser._id,
        externalRef: `TEST-PROOF-${now}-4`,
        product: "odds100",
        amount: 100,
        currency: "GHS",
        provider: "manual",
        status: "proof_submitted",
        phone: "0277334455",
        proofImage: "https://placehold.co/400x600/png?text=Payment+Receipt",
        proofSubmittedAt: new Date(),
        createdAt: new Date(now - 3600 * 1000),
      },
      {
        userId: adminUser._id,
        externalRef: `TEST-PENDING-${now}-5`,
        product: "odds10",
        amount: 25,
        currency: "GHS",
        provider: "moolre",
        status: "pending",
        phone: "0544556677",
        createdAt: new Date(),
      },
    ];

    await Payment.insertMany(samplePayments);
    res.json({
      message: "Generated 5 demo transactions successfully.",
      count: samplePayments.length,
    });
  } catch (err) {
    next(err);
  }
});

adminRouter.delete("/payments/:id", async (req, res, next) => {
  try {
    const rawId = String(req.params.id || "").trim();
    if (!rawId) throw new HttpError(400, "Transaction ID is required");

    let payment = null;
    if (mongoose.isValidObjectId(rawId)) {
      payment = await Payment.findById(rawId);
    }
    if (!payment) {
      const escaped = rawId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      payment = await Payment.findOne({
        $or: [
          { externalRef: rawId },
          { revealCode: rawId },
          { externalRef: new RegExp(`^${escaped}$`, "i") },
        ],
      });
    }
    if (!payment) {
      throw new HttpError(404, "Transaction not found");
    }

    await Payment.findByIdAndDelete(payment._id);
    res.json({
      message: "Transaction deleted successfully.",
      deletedId: payment._id.toString(),
    });
  } catch (err) {
    next(err);
  }
});

// ==========================================
// ADMIN SPLIT PAYOUTS & DISBURSEMENTS
// ==========================================

const payoutRequestSchema = z.object({
  recipient: z.enum(["Forson", "Asamoah"]),
  amount: z.coerce.number().positive("Amount must be greater than 0"),
  currency: z.enum(["GHS", "NGN"]).default("GHS"),
  method: z.enum(["mobile_money", "bank"]),
  network: z.string().trim().optional(),
  phone: z.string().trim().optional(),
  bankName: z.string().trim().optional(),
  accountNumber: z.string().trim().optional(),
  accountName: z.string().trim().min(2, "Account holder name is required"),
  branch: z.string().trim().optional(),
  notes: z.string().trim().optional(),
});

/** Monday 00:00 (server local time) of the week containing `d`. */
function getWeekStart(d: Date): Date {
  const day = d.getDay();
  const diffToMonday = day === 0 ? -6 : 1 - day;
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + diffToMonday, 0, 0, 0, 0);
}

function addDays(d: Date, days: number): Date {
  const out = new Date(d);
  out.setDate(out.getDate() + days);
  return out;
}

type PayoutSummary = {
  earnedGhs: number;
  earnedNgn: number;
  paidGhs: number;
  paidNgn: number;
  pendingGhs: number;
  pendingNgn: number;
  availableGhs: number;
  availableNgn: number;
};

/**
 * Payout balances are strict per week (Mon 00:00 – next Mon 00:00):
 * each partner can only request their 60% / 40% share of that week's paid sales.
 * Unrequested share does not carry over to the next week.
 */
async function computeWeeklyPayouts(weekStart: Date) {
  const weekEnd = addDays(weekStart, 7);
  const round = (val: number) => Math.round(val * 100) / 100;

  const [paidPayments, payouts] = await Promise.all([
    Payment.find({
      status: "paid",
      createdAt: { $gte: weekStart, $lt: weekEnd },
    }).select("amount currency"),
    Payout.find({
      $or: [
        { weekStart },
        // Older payouts created before weekStart existed: bucket by request date
        { weekStart: null, createdAt: { $gte: weekStart, $lt: weekEnd } },
      ],
    }).sort({ createdAt: -1 }),
  ]);

  let grossGhs = 0;
  let grossNgn = 0;
  for (const p of paidPayments) {
    if ((p.currency || "GHS").toUpperCase() === "NGN") grossNgn += p.amount || 0;
    else grossGhs += p.amount || 0;
  }

  const make = (share: number, recipient: "Forson" | "Asamoah"): PayoutSummary => {
    let paidGhs = 0;
    let paidNgn = 0;
    let pendingGhs = 0;
    let pendingNgn = 0;
    for (const po of payouts) {
      if (po.recipient !== recipient) continue;
      const isNgn = (po.currency || "GHS").toUpperCase() === "NGN";
      const amt = po.amount || 0;
      if (po.status === "paid") {
        if (isNgn) paidNgn += amt;
        else paidGhs += amt;
      } else if (po.status === "pending") {
        if (isNgn) pendingNgn += amt;
        else pendingGhs += amt;
      }
    }
    const earnedGhs = round(grossGhs * share);
    const earnedNgn = round(grossNgn * share);
    return {
      earnedGhs,
      earnedNgn,
      paidGhs: round(paidGhs),
      paidNgn: round(paidNgn),
      pendingGhs: round(pendingGhs),
      pendingNgn: round(pendingNgn),
      availableGhs: round(Math.max(0, earnedGhs - paidGhs - pendingGhs)),
      availableNgn: round(Math.max(0, earnedNgn - paidNgn - pendingNgn)),
    };
  };

  return {
    weekStart,
    weekEnd,
    payouts,
    summary: {
      forson: make(0.6, "Forson"),
      asamoah: make(0.4, "Asamoah"),
    },
  };
}

adminRouter.get("/payouts", async (req, res, next) => {
  try {
    const currentWeekStart = getWeekStart(new Date());
    const requested = parseDayParam(req.query.week);
    const selectedWeekStart = requested ? getWeekStart(requested) : currentWeekStart;
    const isCurrentWeek = selectedWeekStart.getTime() === currentWeekStart.getTime();

    const [selected, current] = await Promise.all([
      computeWeeklyPayouts(selectedWeekStart),
      isCurrentWeek ? null : computeWeeklyPayouts(currentWeekStart),
    ]);
    const payouts = selected.payouts;
    const summary = selected.summary;
    const currentSummary = (current ?? selected).summary;

    const serialized = payouts.map((p) => ({
      id: p._id.toString(),
      recipient: p.recipient,
      splitPercentage: p.splitPercentage,
      amount: p.amount,
      currency: p.currency,
      method: p.method,
      network: p.network || "",
      phone: p.phone || "",
      bankName: p.bankName || "",
      accountNumber: p.accountNumber || "",
      accountName: p.accountName || "",
      branch: p.branch || "",
      notes: p.notes || "",
      status: p.status,
      requestedBy: p.requestedBy || "",
      weekStart: p.weekStart || null,
      paidAt: p.paidAt || null,
      paidBy: p.paidBy || "",
      paidReference: p.paidReference || "",
      createdAt: p.createdAt,
      updatedAt: p.updatedAt,
    }));

    res.json({
      payouts: serialized,
      summary,
      week: {
        start: selected.weekStart.toISOString(),
        end: selected.weekEnd.toISOString(),
        isCurrent: isCurrentWeek,
      },
      currentWeek: {
        start: currentWeekStart.toISOString(),
        summary: currentSummary,
      },
    });
  } catch (err) {
    next(err);
  }
});

adminRouter.post("/payouts", async (req: AuthedRequest, res, next) => {
  try {
    const body = payoutRequestSchema.parse(req.body);

    if (body.method === "mobile_money") {
      if (!body.phone || body.phone.length < 8) {
        throw new HttpError(400, "Mobile Money phone number is required (min 8 digits)");
      }
      if (!body.network) {
        throw new HttpError(400, "Mobile Money network provider is required");
      }
    } else if (body.method === "bank") {
      if (!body.bankName) {
        throw new HttpError(400, "Bank name is required");
      }
      if (!body.accountNumber || body.accountNumber.length < 6) {
        throw new HttpError(400, "Bank account number is required (min 6 digits)");
      }
    }

    const splitPercentage = body.recipient === "Forson" ? 60 : 40;
    const requestedBy = req.user?.name || req.user?.email || body.recipient;
    const amount = Math.round(body.amount * 100) / 100;

    // Requests always draw from the current week's share and can't exceed it.
    // Payouts stay "pending" until an admin explicitly marks them paid.
    const weekStart = getWeekStart(new Date());
    const { summary } = await computeWeeklyPayouts(weekStart);
    const mine = body.recipient === "Forson" ? summary.forson : summary.asamoah;
    const available = body.currency === "NGN" ? mine.availableNgn : mine.availableGhs;
    if (amount > available + 0.001) {
      const sym = body.currency === "NGN" ? "₦" : "₵";
      throw new HttpError(
        400,
        available > 0
          ? `${body.recipient} can request at most ${sym}${available.toFixed(2)} this week (${splitPercentage}% share, minus payouts already requested).`
          : `${body.recipient} has no ${body.currency} balance left to request this week (${splitPercentage}% share).`
      );
    }

    const payout = await Payout.create({
      recipient: body.recipient,
      splitPercentage,
      weekStart,
      amount,
      currency: body.currency,
      method: body.method,
      network: body.network || "",
      phone: body.phone || "",
      bankName: body.bankName || "",
      accountNumber: body.accountNumber || "",
      accountName: body.accountName,
      branch: body.branch || "",
      notes: body.notes || "",
      status: "pending",
      requestedBy,
    });

    res.status(201).json({
      payout: {
        id: payout._id.toString(),
        recipient: payout.recipient,
        splitPercentage: payout.splitPercentage,
        amount: payout.amount,
        currency: payout.currency,
        method: payout.method,
        network: payout.network,
        phone: payout.phone,
        bankName: payout.bankName,
        accountNumber: payout.accountNumber,
        accountName: payout.accountName,
        branch: payout.branch,
        notes: payout.notes,
        status: payout.status,
        requestedBy: payout.requestedBy,
        createdAt: payout.createdAt,
      },
      message: `Payout request of ${payout.currency} ${payout.amount.toFixed(2)} for ${payout.recipient} (${splitPercentage}%) submitted successfully.`,
    });
  } catch (err) {
    next(err);
  }
});

adminRouter.patch("/payouts/:id/mark-paid", async (req: AuthedRequest, res, next) => {
  try {
    const payout = await Payout.findById(req.params.id);
    if (!payout) throw new HttpError(404, "Payout request not found");
    if (payout.status === "paid") {
      return res.json({
        payout,
        message: "Payout is already marked as paid.",
      });
    }

    payout.status = "paid";
    payout.paidAt = new Date();
    payout.paidBy = req.user?.name || req.user?.email || "Admin";
    if (req.body.paidReference) {
      payout.paidReference = String(req.body.paidReference).trim();
    }
    await payout.save();

    res.json({
      payout: {
        id: payout._id.toString(),
        recipient: payout.recipient,
        splitPercentage: payout.splitPercentage,
        amount: payout.amount,
        currency: payout.currency,
        method: payout.method,
        network: payout.network,
        phone: payout.phone,
        bankName: payout.bankName,
        accountNumber: payout.accountNumber,
        accountName: payout.accountName,
        status: payout.status,
        paidAt: payout.paidAt,
        paidBy: payout.paidBy,
        paidReference: payout.paidReference,
      },
      message: `Payout of ${payout.currency} ${payout.amount.toFixed(2)} to ${payout.recipient} (${payout.splitPercentage}%) marked as paid successfully!`,
    });
  } catch (err) {
    next(err);
  }
});

adminRouter.patch("/payouts/:id/reject", async (_req, res, next) => {
  try {
    const payout = await Payout.findById(_req.params.id);
    if (!payout) throw new HttpError(404, "Payout request not found");

    payout.status = "rejected";
    if (_req.body.reason) {
      payout.notes = (payout.notes ? payout.notes + " | " : "") + "Rejected: " + String(_req.body.reason).trim();
    }
    await payout.save();

    res.json({
      payout,
      message: "Payout marked as rejected.",
    });
  } catch (err) {
    next(err);
  }
});

adminRouter.delete("/payouts/:id", async (req, res, next) => {
  try {
    const payout = await Payout.findById(req.params.id);
    if (!payout) throw new HttpError(404, "Payout request not found");

    await Payout.findByIdAndDelete(payout._id);
    res.json({
      message: "Payout request deleted successfully.",
      deletedId: req.params.id,
    });
  } catch (err) {
    next(err);
  }
});



// ==========================================
// COMPLIMENTARY VIP CODES (issued by admin)
// ==========================================
// Stored as a paid VIP Payment with amount 0 and provider "admin", so the code
// works through the normal reveal flow with the usual VIP limits
// (2 devices, 3 unlocks a day) and expires like any VIP pass. Excluded from
// revenue analytics.

const vipCodeSchema = z.object({
  days: z.coerce.number().int().min(1).max(90).default(7),
  note: z.string().trim().max(120).optional().default(""),
  phone: z.string().trim().max(20).optional().default(""),
  sendSms: z.boolean().optional().default(false),
});

function serializeVipCode(p: {
  _id: { toString(): string };
  revealCode?: string | null;
  proofNote?: string | null;
  phone?: string | null;
  vipExpiresAt?: Date | null;
  deviceIds?: string[] | null;
  unlockCount?: number | null;
  smsSent?: boolean | null;
  requestedByName?: string;
  createdAt?: Date;
}) {
  const now = new Date();
  const expiresAt = codeExpiry({ codeType: "vip", product: "vip", vipExpiresAt: p.vipExpiresAt, createdAt: p.createdAt });
  return {
    id: p._id.toString(),
    code: p.revealCode || "",
    note: p.proofNote || "",
    phone: p.phone || "",
    expiresAt,
    active: expiresAt > now,
    devicesUsed: (p.deviceIds ?? []).length,
    unlockCount: p.unlockCount ?? 0,
    smsSent: Boolean(p.smsSent),
    createdAt: p.createdAt,
  };
}

adminRouter.get("/vip-codes", async (_req, res, next) => {
  try {
    const codes = await Payment.find({ provider: "admin", product: "vip" })
      .sort({ createdAt: -1 })
      .limit(200);
    res.json({ codes: codes.map(serializeVipCode) });
  } catch (err) {
    next(err);
  }
});

adminRouter.post("/vip-codes", async (req: AuthedRequest, res, next) => {
  try {
    const body = vipCodeSchema.parse(req.body ?? {});
    const now = new Date();
    const revealCode = await generateUniqueRevealCode("vip");

    const payment = await Payment.create({
      userId: req.user!.id,
      externalRef: `ADM-VIP-${randomUUID().replace(/-/g, "").slice(0, 16)}`,
      product: "vip",
      amount: 0,
      currency: "GHS",
      provider: "admin",
      status: "paid",
      phone: body.phone,
      proofNote: body.note,
      revealCode,
      codeType: "vip",
      maxUnlocks: body.days * 3,
      maxDailyUnlocks: 3,
      vipExpiresAt: new Date(now.getTime() + body.days * 24 * 60 * 60 * 1000),
      paidAt: now,
      slipViewed: true,
    });

    let smsSent = false;
    if (body.sendSms && body.phone) {
      smsSent = await sendMoolreSms(
        body.phone,
        `Oddnext: you've been given VIP access for ${body.days} day${body.days === 1 ? "" : "s"}. Your unlock code is ${revealCode}. Enter it on the site to view all boards. Do not share this code.`
      ).catch(() => false);
      if (smsSent) {
        payment.smsSent = true;
        await payment.save();
      }
    }

    res.status(201).json({
      code: serializeVipCode(payment),
      smsSent,
      message:
        body.sendSms && body.phone
          ? smsSent
            ? `VIP code ${revealCode} created and sent by SMS to ${maskPhone(body.phone)}.`
            : `VIP code ${revealCode} created, but the SMS could not be sent (Nigerian numbers aren't supported). Share it manually.`
          : `VIP code ${revealCode} created. Valid for ${body.days} day${body.days === 1 ? "" : "s"}.`,
    });
  } catch (err) {
    next(err);
  }
});

adminRouter.post("/vip-codes/:id/revoke", async (req, res, next) => {
  try {
    const id = String(req.params.id);
    const payment = mongoose.isValidObjectId(id)
      ? await Payment.findOne({ _id: id, provider: "admin" })
      : null;
    if (!payment) throw new HttpError(404, "VIP code not found");
    const now = new Date();
    payment.vipExpiresAt = now;
    payment.activeSessionExpiresAt = now;
    payment.activeSessionToken = "";
    await payment.save();
    res.json({ code: serializeVipCode(payment), message: `Code ${payment.revealCode} revoked.` });
  } catch (err) {
    next(err);
  }
});

// ==========================================
// SMS BROADCASTS TO CUSTOMERS
// ==========================================
// Texts every distinct phone number with a paid purchase. Nigerian numbers are
// skipped (SMS provider doesn't support +234). Sending runs in the background
// and progress is stored on the Broadcast record so the admin page can poll it.

type BroadcastAudience = "all" | "vip" | "recent";

const broadcastSchemaBody = z.object({
  message: z.string().trim().min(3, "Write a message").max(459, "Keep it under 459 characters (3 SMS)"),
  audience: z.enum(["all", "vip", "recent"]).default("all"),
  testPhone: z.string().trim().max(20).optional().default(""),
});

async function collectAudiencePhones(audience: BroadcastAudience) {
  const now = new Date();
  const filter: Record<string, unknown> = { status: "paid", phone: { $nin: ["", null] } };
  if (audience === "vip") {
    filter.$or = [{ product: "vip" }, { codeType: "vip" }];
    filter.vipExpiresAt = { $gt: now };
  } else if (audience === "recent") {
    filter.createdAt = { $gte: new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000) };
  }
  const rawPhones: string[] = await Payment.distinct("phone", filter);

  const ghana = new Set<string>();
  let nigeria = 0;
  const seenNg = new Set<string>();
  for (const raw of rawPhones) {
    const digits = String(raw || "").replace(/\D/g, "");
    if (digits.length < 9) continue;
    const formatted = formatPhoneForMoolre(String(raw));
    if (formatted.startsWith("234")) {
      if (!seenNg.has(formatted)) {
        seenNg.add(formatted);
        nigeria += 1;
      }
      continue;
    }
    ghana.add(formatted);
  }
  return { phones: [...ghana], nigeria };
}

function serializeBroadcast(b: {
  _id: { toString(): string };
  message: string;
  audience?: string | null;
  status?: string | null;
  total?: number | null;
  sent?: number | null;
  failed?: number | null;
  skippedNigeria?: number | null;
  createdBy?: string | null;
  createdAt?: Date;
  finishedAt?: Date | null;
}) {
  return {
    id: b._id.toString(),
    message: b.message,
    audience: b.audience || "all",
    status: b.status || "done",
    total: b.total ?? 0,
    sent: b.sent ?? 0,
    failed: b.failed ?? 0,
    skippedNigeria: b.skippedNigeria ?? 0,
    createdBy: b.createdBy || "",
    createdAt: b.createdAt,
    finishedAt: b.finishedAt ?? null,
  };
}

async function runBroadcast(broadcastId: string, phones: string[], message: string) {
  const CONCURRENCY = 5;
  let sent = 0;
  let failed = 0;
  let index = 0;

  async function worker() {
    while (index < phones.length) {
      const phone = phones[index++];
      const ok = await sendMoolreSms(phone, message).catch(() => false);
      if (ok) sent += 1;
      else failed += 1;
      // Save progress every 20 messages
      if ((sent + failed) % 20 === 0) {
        await Broadcast.updateOne({ _id: broadcastId }, { $set: { sent, failed } }).catch(() => {});
      }
    }
  }

  try {
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, phones.length) }, worker));
  } finally {
    await Broadcast.updateOne(
      { _id: broadcastId },
      { $set: { sent, failed, status: "done", finishedAt: new Date() } }
    ).catch(() => {});
  }
}

adminRouter.get("/messages/audience", async (req, res, next) => {
  try {
    const audience = z.enum(["all", "vip", "recent"]).catch("all").parse(req.query.audience);
    const { phones, nigeria } = await collectAudiencePhones(audience);
    res.json({ audience, ghana: phones.length, nigeria });
  } catch (err) {
    next(err);
  }
});

adminRouter.get("/messages", async (_req, res, next) => {
  try {
    const list = await Broadcast.find().sort({ createdAt: -1 }).limit(50);
    res.json({ broadcasts: list.map(serializeBroadcast) });
  } catch (err) {
    next(err);
  }
});

adminRouter.post("/messages", async (req: AuthedRequest, res, next) => {
  try {
    const body = broadcastSchemaBody.parse(req.body ?? {});

    // Test send: one number only, nothing recorded
    if (body.testPhone) {
      const target = formatPhoneForMoolre(body.testPhone);
      if (target.startsWith("234")) {
        throw new HttpError(400, "SMS can't be sent to Nigerian (+234) numbers. Use a Ghana number for the test.");
      }
      const ok = await sendMoolreSms(target, body.message).catch(() => false);
      if (!ok) throw new HttpError(502, "Test SMS failed. Check the number and your Moolre SMS credit.");
      res.json({ test: true, message: `Test SMS sent to ${maskPhone(target)}.` });
      return;
    }

    // Ignore a "sending" record with no progress for 30 min (e.g. server restarted mid-send)
    const staleBefore = new Date(Date.now() - 30 * 60 * 1000);
    await Broadcast.updateMany(
      { status: "sending", updatedAt: { $lt: staleBefore } },
      { $set: { status: "done", finishedAt: new Date() } }
    );
    const running = await Broadcast.findOne({ status: "sending" });
    if (running) {
      throw new HttpError(409, "A message is still being sent. Wait for it to finish before sending another.");
    }

    const { phones, nigeria } = await collectAudiencePhones(body.audience);
    if (phones.length === 0) {
      throw new HttpError(400, "No Ghana customers with a phone number match this audience.");
    }

    const broadcast = await Broadcast.create({
      message: body.message,
      audience: body.audience,
      status: "sending",
      total: phones.length,
      skippedNigeria: nigeria,
      createdBy: req.user?.name || req.user?.email || "Admin",
    });

    // Fire and forget: progress is written to the Broadcast record
    void runBroadcast(broadcast._id.toString(), phones, body.message);

    res.status(202).json({
      broadcast: serializeBroadcast(broadcast),
      message: `Sending to ${phones.length} customer${phones.length === 1 ? "" : "s"}…`,
    });
  } catch (err) {
    next(err);
  }
});
