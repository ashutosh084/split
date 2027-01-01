import { Hono } from "hono";
import { z } from "zod";
import { zValidator } from "@hono/zod-validator";
import type { Bindings, Variables } from "../types";
import { authRequired } from "../middleware/auth";
import { uuid } from "../utils/helpers";
import {
  fetchSplitsByExpense,
  fetchTagObjectsByExpense,
  parseCursor,
} from "../utils/balances";
import {
  notifyExpenseAdded,
  notifyExpenseAssignedToGroup,
} from "../utils/email-notifications";

// --- Schemas ---

const splitSchema = z.object({
  userId: z.string().min(1, "User ID is required"),
  amountOwed: z.number().nonnegative().max(10_000_000, "Amount too large"),
});

const createExpenseSchema = z.object({
  amount: z.number().positive().max(10_000_000, "Amount too large"),
  name: z.string().min(1).max(200),
  description: z.string().max(500).optional(),
  tags: z.array(z.string().min(1).max(50)).optional(),
  splits: z.array(splitSchema).min(1),
  groupId: z.string().min(1).optional(),
  payerId: z.string().min(1).optional(),
});

const assignGroupSchema = z.object({
  groupId: z.string().min(1, "Group ID is required"),
});

export const expenseRoutes = new Hono<{
  Bindings: Bindings;
  Variables: Variables;
}>();

// All expense routes require authentication
expenseRoutes.use("*", authRequired);

/**
 * POST /api/expenses
 * Creates a new expense with splits and optional tags.
 * Validates that the sum of all splits equals the expense amount.
 * Executed in a D1 batch for atomicity.
 */
expenseRoutes.post("/", zValidator("json", createExpenseSchema), async (c) => {
  const { amount, name, description, tags, splits, groupId, payerId } =
    c.req.valid("json");
  const currentUser = c.get("user");
  const db = c.env.DB;

  const effectivePayerId = payerId || currentUser.userId;

  // Validate: no duplicate participants in splits
  if (new Set(splits.map((s) => s.userId)).size !== splits.length) {
    return c.json({ error: "Duplicate user in splits" }, 400);
  }

  // Validate: sum of splits must equal amount
  const splitSum = splits.reduce((sum, s) => sum + s.amountOwed, 0);
  if (Math.abs(splitSum - amount) > 0.01) {
    return c.json(
      {
        error: `Split sum (${splitSum}) must equal the total amount (${amount})`,
      },
      400,
    );
  }

  // Validate group membership when groupId is provided
  if (groupId) {
    const group = await db
      .prepare("SELECT id FROM Groups WHERE id = ?")
      .bind(groupId)
      .first<{ id: string }>();
    if (!group) {
      return c.json({ error: "Group not found" }, 404);
    }

    const memberRows = await db
      .prepare("SELECT user_id FROM GroupMembers WHERE group_id = ?")
      .bind(groupId)
      .all<{ user_id: string }>();
    const memberSet = new Set((memberRows.results || []).map((r) => r.user_id));

    if (!memberSet.has(currentUser.userId)) {
      return c.json({ error: "You are not a member of this group" }, 403);
    }

    const participantIds = Array.from(
      new Set([effectivePayerId, ...splits.map((s) => s.userId)]),
    );
    const nonMembers = participantIds.filter((uid) => !memberSet.has(uid));
    if (nonMembers.length > 0) {
      return c.json(
        {
          error:
            "All expense participants and the payer must be members of the selected group",
        },
        400,
      );
    }
  }

  const expenseId = uuid();
  const now = Math.floor(Date.now() / 1000);

  // Build batch statements
  const statements: D1PreparedStatement[] = [];

  // 1. Insert the expense
  statements.push(
    db
      .prepare(
        "INSERT INTO Expenses (id, payer_id, created_by, amount, name, description, group_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      )
      .bind(
        expenseId,
        effectivePayerId,
        currentUser.userId,
        amount,
        name,
        description || null,
        groupId || null,
        now,
      ),
  );

  // 2. Insert splits (payer's share or 0-amount shares are auto-marked as paid)
  for (const split of splits) {
    const isPaid =
      split.userId === effectivePayerId || split.amountOwed === 0 ? 1 : 0;
    statements.push(
      db
        .prepare(
          "INSERT INTO ExpenseSplits (id, expense_id, user_id, amount_owed, is_paid) VALUES (?, ?, ?, ?, ?)",
        )
        .bind(uuid(), expenseId, split.userId, split.amountOwed, isPaid),
    );
  }

  // 3. Insert tags if provided
  if (tags && tags.length > 0) {
    for (const tagName of tags) {
      // Upsert: get or create tag
      let tag = await db
        .prepare("SELECT id FROM Tags WHERE name = ?")
        .bind(tagName)
        .first<{ id: string }>();

      if (!tag) {
        const tagId = uuid();
        await db
          .prepare("INSERT INTO Tags (id, name) VALUES (?, ?)")
          .bind(tagId, tagName)
          .run();
        tag = { id: tagId };
      }

      statements.push(
        db
          .prepare("INSERT INTO ExpenseTags (expense_id, tag_id) VALUES (?, ?)")
          .bind(expenseId, tag.id),
      );

      // Track that this user has used this tag (for suggestions)
      await db
        .prepare(
          "INSERT OR IGNORE INTO UserTags (user_id, tag_id) VALUES (?, ?)",
        )
        .bind(currentUser.userId, tag.id)
        .run();
    }
  }

  // Execute all statements in a batch
  await db.batch(statements);

  c.executionCtx?.waitUntil
    ? c.executionCtx.waitUntil(
        notifyExpenseAdded(
          db,
          c.env,
          {
            name,
            amount,
            payerId: effectivePayerId,
            groupId: groupId || undefined,
          },
          splits,
        ),
      )
    : notifyExpenseAdded(
        db,
        c.env,
        {
          name,
          amount,
          payerId: effectivePayerId,
          groupId: groupId || undefined,
        },
        splits,
      ).catch((err) =>
        console.error("[EMAIL] Expense dispatch error:", err),
      );

  return c.json({ message: "Expense created", expenseId }, 201);
});

/**
 * PATCH /api/expenses/:id/settle
 * Requests settlement for the current user's split.
 * Sets settlement_requested = 1. The payer must approve to finalize.
 */
expenseRoutes.patch("/:id/settle", async (c) => {
  const expenseId = c.req.param("id");
  const currentUser = c.get("user");
  const db = c.env.DB;

  const split = await db
    .prepare(
      "SELECT id, user_id, is_paid, settlement_requested FROM ExpenseSplits WHERE expense_id = ? AND user_id = ?",
    )
    .bind(expenseId, currentUser.userId)
    .first<{
      id: string;
      user_id: string;
      is_paid: number;
      settlement_requested: number;
    }>();

  if (!split) {
    return c.json({ error: "You are not part of this expense" }, 403);
  }

  if (split.is_paid) {
    return c.json({ error: "Already settled" }, 400);
  }

  if (split.settlement_requested) {
    return c.json(
      { error: "Settlement already requested — awaiting payer approval" },
      400,
    );
  }

  await db
    .prepare(
      "UPDATE ExpenseSplits SET settlement_requested = 1 WHERE expense_id = ? AND user_id = ?",
    )
    .bind(expenseId, currentUser.userId)
    .run();

  return c.json({ message: "Settlement requested — awaiting payer approval" });
});

/**
 * PATCH /api/expenses/:id/settle/:splitId/approve
 * Approves a settlement request. Only the payer of the expense can approve.
 */
expenseRoutes.patch("/:id/settle/:splitId/approve", async (c) => {
  const expenseId = c.req.param("id");
  const splitId = c.req.param("splitId");
  const currentUser = c.get("user");
  const db = c.env.DB;

  // Verify the current user is the payer
  const expense = await db
    .prepare("SELECT id, payer_id FROM Expenses WHERE id = ?")
    .bind(expenseId)
    .first<{ id: string; payer_id: string }>();

  if (!expense) {
    return c.json({ error: "Expense not found" }, 404);
  }

  if (expense.payer_id !== currentUser.userId) {
    return c.json({ error: "Only the payer can approve settlements" }, 403);
  }

  const split = await db
    .prepare(
      "SELECT id, is_paid, settlement_requested FROM ExpenseSplits WHERE id = ? AND expense_id = ?",
    )
    .bind(splitId, expenseId)
    .first<{ id: string; is_paid: number; settlement_requested: number }>();

  if (!split) {
    return c.json({ error: "Split not found" }, 404);
  }

  if (split.is_paid) {
    return c.json({ error: "Already settled" }, 400);
  }

  if (!split.settlement_requested) {
    return c.json({ error: "No settlement request to approve" }, 400);
  }

  await db
    .prepare(
      "UPDATE ExpenseSplits SET is_paid = 1, settlement_requested = 0 WHERE id = ?",
    )
    .bind(splitId)
    .run();

  return c.json({ message: "Settlement approved" });
});

/**
 * GET /api/expenses
 * Lists expenses the current user is involved in using keyset cursor pagination.
 * Query params: ?limit=20 (1-50), ?cursor=<createdAt>:<id>, ?tag=<name|__untagged__>
 */
expenseRoutes.get("/", async (c) => {
  const currentUser = c.get("user");
  const db = c.env.DB;

  const limitParam = parseInt(c.req.query("limit") || "20", 10);
  const limit = Math.min(Math.max(Number.isNaN(limitParam) ? 20 : limitParam, 1), 50);

  const cursorParsed = parseCursor(c.req.query("cursor"));
  if (!cursorParsed.ok) {
    return c.json(
      { error: "Invalid cursor format. Expected '<createdAt>:<id>'." },
      400,
    );
  }
  const cursor = cursorParsed.value;
  const tagFilter = c.req.query("tag")?.trim();

  let query = `
    SELECT DISTINCT e.id, e.payer_id, e.created_by, e.group_id, e.amount, e.name, e.description, e.created_at,
                    p.name as payer_name, g.name as group_name
    FROM Expenses e
    JOIN Users p ON e.payer_id = p.id
    JOIN ExpenseSplits s ON s.expense_id = e.id
    LEFT JOIN Groups g ON e.group_id = g.id
    WHERE (s.user_id = ? OR e.payer_id = ?)
  `;
  const bindings: unknown[] = [currentUser.userId, currentUser.userId];

  if (tagFilter === "__untagged__") {
    query +=
      " AND NOT EXISTS (SELECT 1 FROM ExpenseTags et WHERE et.expense_id = e.id)";
  } else if (tagFilter) {
    query +=
      " AND EXISTS (SELECT 1 FROM ExpenseTags et JOIN Tags t ON t.id = et.tag_id WHERE et.expense_id = e.id AND t.name = ?)";
    bindings.push(tagFilter);
  }

  if (cursor) {
    query += " AND (e.created_at < ? OR (e.created_at = ? AND e.id < ?))";
    bindings.push(cursor.ts, cursor.ts, cursor.id);
  }

  query += " ORDER BY e.created_at DESC, e.id DESC LIMIT ?";
  bindings.push(limit + 1);

  const expenses = await db
    .prepare(query)
    .bind(...bindings)
    .all();

  const fetched = expenses.results as Array<Record<string, unknown>>;
  const hasMore = fetched.length > limit;
  const rows = hasMore ? fetched.slice(0, limit) : fetched;

  // Fetch tags and splits for all returned expenses (chunked for D1 100-param safety)
  if (rows.length > 0) {
    const ids = rows.map((r) => r.id as string);
    const [tagsByExpense, splitsByExpense] = await Promise.all([
      fetchTagObjectsByExpense(db, ids),
      fetchSplitsByExpense(db, ids),
    ]);

    for (const row of rows) {
      const id = row.id as string;
      (row as Record<string, unknown>).tags = tagsByExpense[id] || [];
      (row as Record<string, unknown>).splits = splitsByExpense[id] || [];
    }
  }

  const last = rows.length > 0 ? rows[rows.length - 1] : null;
  const nextCursor =
    hasMore && last ? `${Number(last.created_at)}:${last.id as string}` : null;

  return c.json({ expenses: rows, nextCursor, hasMore });
});

/**
 * GET /api/expenses/:id
 * Gets a single expense with its splits and tags.
 */
expenseRoutes.get("/:id", async (c) => {
  const expenseId = c.req.param("id");
  const db = c.env.DB;

  const expense = await db
    .prepare(
      `SELECT e.id, e.payer_id, e.created_by, e.group_id, e.amount, e.name, e.description, e.created_at,
              p.name as payer_name, g.name as group_name
       FROM Expenses e
       JOIN Users p ON e.payer_id = p.id
       LEFT JOIN Groups g ON e.group_id = g.id
       WHERE e.id = ?`,
    )
    .bind(expenseId)
    .first();

  if (!expense) {
    return c.json({ error: "Expense not found" }, 404);
  }

  const splits = await db
    .prepare(
      `SELECT s.id, s.user_id, s.amount_owed, s.is_paid, s.settlement_requested, u.name as user_name
       FROM ExpenseSplits s
       JOIN Users u ON s.user_id = u.id
       WHERE s.expense_id = ?`,
    )
    .bind(expenseId)
    .all();

  const tags = await db
    .prepare(
      `SELECT t.id, t.name
       FROM Tags t
       JOIN ExpenseTags et ON et.tag_id = t.id
       WHERE et.expense_id = ?`,
    )
    .bind(expenseId)
    .all();

  return c.json({
    ...expense,
    splits: splits.results,
    tags: tags.results,
  });
});

/**
 * PATCH /api/expenses/:id/group
 * Assigns an existing standalone expense to a group (one-way; no reassignment).
 * Allowed for the expense creator or an admin.
 * All participants in the expense (payer + all split users) must be members of the target group.
 */
expenseRoutes.patch(
  "/:id/group",
  zValidator("json", assignGroupSchema),
  async (c) => {
    const expenseId = c.req.param("id");
    const { groupId } = c.req.valid("json");
    const currentUser = c.get("user");
    const db = c.env.DB;

    const expense = await db
      .prepare(
        "SELECT id, payer_id, created_by, group_id, name, amount FROM Expenses WHERE id = ?",
      )
      .bind(expenseId)
      .first<{
        id: string;
        payer_id: string;
        created_by: string | null;
        group_id: string | null;
        name: string;
        amount: number;
      }>();

    if (!expense) {
      return c.json({ error: "Expense not found" }, 404);
    }

    if (expense.group_id !== null) {
      return c.json(
        {
          error:
            "Expense is already assigned to a group and cannot be reassigned",
        },
        400,
      );
    }

    const creatorId = expense.created_by || expense.payer_id;
    const isCreator = creatorId === currentUser.userId;
    const isAdmin = currentUser.isAdmin === 1;

    if (!isCreator && !isAdmin) {
      return c.json(
        {
          error:
            "Only the user who created this expense (or an admin) can assign it to a group",
        },
        403,
      );
    }

    const group = await db
      .prepare("SELECT id, name FROM Groups WHERE id = ?")
      .bind(groupId)
      .first<{ id: string; name: string }>();

    if (!group) {
      return c.json({ error: "Group not found" }, 404);
    }

    const memberRows = await db
      .prepare("SELECT user_id FROM GroupMembers WHERE group_id = ?")
      .bind(groupId)
      .all<{ user_id: string }>();
    const memberSet = new Set((memberRows.results || []).map((r) => r.user_id));

    if (!isAdmin && !memberSet.has(currentUser.userId)) {
      return c.json({ error: "You are not a member of this group" }, 403);
    }

    const splitRows = await db
      .prepare("SELECT user_id FROM ExpenseSplits WHERE expense_id = ?")
      .bind(expenseId)
      .all<{ user_id: string }>();

    const participantIds = Array.from(
      new Set([
        expense.payer_id,
        ...(splitRows.results || []).map((r) => r.user_id),
      ]),
    );

    const nonMembers = participantIds.filter((uid) => !memberSet.has(uid));
    if (nonMembers.length > 0) {
      return c.json(
        {
          error:
            "All expense participants must be members of the selected group",
        },
        400,
      );
    }

    await db
      .prepare("UPDATE Expenses SET group_id = ? WHERE id = ?")
      .bind(groupId, expenseId)
      .run();

    const notifyTask = notifyExpenseAssignedToGroup(db, c.env, {
      expenseName: expense.name,
      amount: expense.amount,
      groupName: group.name,
      actorUserId: currentUser.userId,
      participantUserIds: participantIds,
    }).catch((err) =>
      console.error("[EMAIL] Group assign dispatch error:", err),
    );

    if (c.executionCtx?.waitUntil) {
      c.executionCtx.waitUntil(notifyTask);
    } else {
      await notifyTask;
    }

    return c.json({
      message: "Expense assigned to group",
      expenseId,
      groupId: group.id,
      groupName: group.name,
    });
  },
);

/**
 * DELETE /api/expenses/:id
 * Deletes an expense and its associated splits and tags.
 * Only the creator (with payer fallback for legacy rows) or an admin can delete an expense.
 * By default, prevents deletion if any non-payer split is already settled (is_paid = 1),
 * unless ?force=true is supplied by an admin.
 */
expenseRoutes.delete("/:id", async (c) => {
  const expenseId = c.req.param("id");
  const force = c.req.query("force") === "true";
  const currentUser = c.get("user");
  const db = c.env.DB;

  // 1. Fetch the expense
  const expense = await db
    .prepare(
      "SELECT id, payer_id, created_by, name, amount FROM Expenses WHERE id = ?",
    )
    .bind(expenseId)
    .first<{
      id: string;
      payer_id: string;
      created_by: string | null;
      name: string;
      amount: number;
    }>();

  if (!expense) {
    return c.json({ error: "Expense not found" }, 404);
  }

  const creatorId = expense.created_by || expense.payer_id;
  const isOwner = creatorId === currentUser.userId;
  const isAdmin = currentUser.isAdmin === 1;

  // 2. Authorization check
  if (!isOwner && !isAdmin) {
    return c.json(
      {
        error:
          "Only the user who created this expense (or an admin) can delete it",
      },
      403,
    );
  }

  // 3. Check for already settled splits (excluding payer's own split)
  const settledSplits = await db
    .prepare(
      `SELECT COUNT(*) as count 
       FROM ExpenseSplits 
       WHERE expense_id = ? AND user_id != ? AND is_paid = 1`,
    )
    .bind(expenseId, expense.payer_id)
    .first<{ count: number }>();

  if ((settledSplits?.count ?? 0) > 0 && !(isAdmin && force)) {
    return c.json(
      {
        error:
          "Cannot delete expense: one or more participants have already settled their share. Contact an admin if this requires a manual reversal.",
      },
      400,
    );
  }

  // 4. Atomic batch deletion of child tables then parent table
  await db.batch([
    db.prepare("DELETE FROM ExpenseTags WHERE expense_id = ?").bind(expenseId),
    db.prepare("DELETE FROM ExpenseSplits WHERE expense_id = ?").bind(expenseId),
    db.prepare("DELETE FROM Expenses WHERE id = ?").bind(expenseId),
  ]);

  return c.json({
    message: "Expense deleted successfully",
    expenseId,
  });
});

/**
 * POST /api/expenses/scan-bill
 * Processes an uploaded bill/receipt image using Google Gemini (Free Tier)
 * with native JSON schema enforcement.
 */
expenseRoutes.post("/scan-bill", async (c) => {
  const apiKey = c.env.GEMINI_API_KEY;
  if (!apiKey) {
    return c.json(
      {
        error:
          "Gemini API key is not configured. Please set GEMINI_API_KEY in your environment.",
      },
      500,
    );
  }

  let formData: FormData;
  try {
    formData = await c.req.formData();
  } catch {
    return c.json({ error: "Invalid multipart form data." }, 400);
  }

  const file = formData.get("bill_image") as any;
  if (
    !file ||
    typeof file === "string" ||
    typeof file.arrayBuffer !== "function"
  ) {
    return c.json({ error: "No bill image provided in request." }, 400);
  }

  // Convert ArrayBuffer to Base64
  const arrayBuffer = (await file.arrayBuffer()) as ArrayBuffer;
  const bytes = new Uint8Array(arrayBuffer);
  let binary = "";
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  const base64Image = btoa(binary);
  const mimeType = file.type || "image/jpeg";

  const cleanApiKey = apiKey.trim();

  const modelsToTry = [
    "gemini-3.5-flash-lite",
    "gemini-flash-lite-latest",
    "gemini-3.1-flash-lite",
    "gemini-3.8-flash",
    "gemini-3.7-flash",
    "gemini-3.5-flash",
    "gemini-flash-latest",
  ];

  const payload = {
    contents: [
      {
        parts: [
          {
            text: "Extract the merchant or restaurant name, the exact grand total bill amount, and an itemized description or menu items from this receipt image. Strictly adhere to the requested JSON schema.",
          },
          {
            inlineData: {
              mimeType: mimeType,
              data: base64Image,
            },
          },
        ],
      },
    ],
    generationConfig: {
      temperature: 0.1,
      responseMimeType: "application/json",
      responseSchema: {
        type: "OBJECT",
        properties: {
          name: {
            type: "STRING",
            description: "Merchant, store, restaurant, or expense title.",
          },
          amount: {
            type: "NUMBER",
            description: "Grand total monetary amount on receipt.",
          },
          description: {
            type: "STRING",
            description: "Itemized summary of items or menu lines from the bill.",
          },
        },
        required: ["name", "amount"],
      },
    },
  };

  let rawJsonText: string | null = null;
  let lastError = "";

  for (const model of modelsToTry) {
    let attempts = 0;
    const maxAttempts = 2;

    while (attempts < maxAttempts) {
      attempts++;
      const geminiEndpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
      try {
        const response = await fetch(geminiEndpoint, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": cleanApiKey,
          },
          body: JSON.stringify(payload),
        });

        if (response.ok) {
          const result = (await response.json()) as any;
          rawJsonText = result?.candidates?.[0]?.content?.parts?.[0]?.text;
          if (rawJsonText) break;
        } else {
          const errText = await response.text();
          console.error(
            `[Gemini API Error] Model: ${model} (Attempt ${attempts}/${maxAttempts}), Status: ${response.status}`,
            errText,
          );
          lastError = `Model ${model} (${response.status}): ${errText}`;

          // Transient 503 high demand spike or 429 rate limit: backoff and retry
          if (response.status === 503 || response.status === 429) {
            await new Promise((resolve) => setTimeout(resolve, 1000));
            continue;
          } else {
            break; // 404/400 etc - try next model
          }
        }
      } catch (e) {
        lastError = e instanceof Error ? e.message : "Network error";
      }
    }

    if (rawJsonText) break;
  }

  if (!rawJsonText) {
    console.error("Gemini Scan Error:", lastError);
    return c.json(
      {
        error:
          "Unable to scan bill receipt. Please verify your Gemini API key or enter details manually.",
      },
      422,
    );
  }

  try {
    const extractedData = JSON.parse(rawJsonText);
    return c.json({
      name: extractedData.name || "Scanned Bill",
      amount: Number(extractedData.amount) || 0,
      description: extractedData.description || "",
    });
  } catch (err) {
    return c.json(
      {
        error:
          "Unable to parse structured receipt details. Please enter manually.",
      },
      500,
    );
  }
});

// --- Candidate user & parse-voice schemas ---

const candidateUserSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  username: z.string().optional().nullable(),
});

const parseVoiceSchema = z
  .object({
    text: z.string().max(2000).optional(),
    audioBase64: z.string().optional(),
    audioMimeType: z.string().optional(),
    language: z.enum(["en-IN", "hi-IN", "auto"]).default("auto"),
    context: z.object({
      currentUserId: z.string().min(1),
      currentUserName: z.string().min(1),
      isGroup: z.boolean(),
      groupId: z.string().optional(),
      groupName: z.string().optional(),
      candidates: z.array(candidateUserSchema),
    }),
  })
  .refine((data) => Boolean(data.text?.trim()) || Boolean(data.audioBase64), {
    message: "Either text transcript or audio recording must be provided.",
  });

const transcribeLiveSchema = z.object({
  audioBase64: z.string().min(1),
  audioMimeType: z.string().optional(),
  language: z.enum(["en-IN", "hi-IN", "auto"]).default("auto"),
});

/**
 * POST /api/expenses/transcribe-live
 * Provides fast verbatim text transcription for on-the-fly live speech display.
 */
expenseRoutes.post(
  "/transcribe-live",
  zValidator("json", transcribeLiveSchema),
  async (c) => {
    const { audioBase64, audioMimeType } = c.req.valid("json");
    const apiKey = c.env.GEMINI_API_KEY;

    if (!apiKey) {
      return c.json({ text: "" });
    }

    const cleanApiKey = apiKey.trim();

    const promptText = `Transcribe the spoken audio into text verbatim. The speaker may be speaking English (India), Hindi, or Hinglish.
Output ONLY the plain transcription text. Do NOT add markdown, explanations, introductory remarks, or quotation marks. If no intelligible speech is heard, output an empty string.`;

    const payload = {
      contents: [
        {
          parts: [
            { text: promptText },
            {
              inlineData: {
                mimeType: audioMimeType || "audio/webm",
                data: audioBase64,
              },
            },
          ],
        },
      ],
      generationConfig: {
        temperature: 0.0,
      },
    };

    const modelsToTry = [
      "gemini-2.5-flash",
      "gemini-2.0-flash",
      "gemini-1.5-flash",
      "gemini-flash-latest",
    ];

    let transcribedText = "";

    for (const model of modelsToTry) {
      const geminiEndpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
      try {
        const response = await fetch(geminiEndpoint, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": cleanApiKey,
          },
          body: JSON.stringify(payload),
        });

        if (response.ok) {
          const result = (await response.json()) as any;
          transcribedText =
            result?.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || "";
          if (transcribedText) break;
        }
      } catch (e) {
        // fallback to next model
      }
    }

    return c.json({ text: transcribedText });
  },
);

/**
 * POST /api/expenses/parse-voice
 * Parses a spoken voice transcript or direct audio recording into structured expense data.
 */
expenseRoutes.post(
  "/parse-voice",
  zValidator("json", parseVoiceSchema),
  async (c) => {
    const { text, audioBase64, audioMimeType, context } = c.req.valid("json");
    const apiKey = c.env.GEMINI_API_KEY;

    if (!apiKey) {
      return c.json(
        {
          isResolved: false,
          error:
            "Gemini API key is not configured. Please set GEMINI_API_KEY in worker secrets.",
        },
        503,
      );
    }

    const cleanApiKey = apiKey.trim();

    const candidatesList = context.candidates
      .map(
        (cand) =>
          `- ${cand.name} (ID: "${cand.id}"${cand.username ? `, @${cand.username}` : ""})`,
      )
      .join("\n");

    const promptText = `You are an intelligent expense parser for the Split expense manager app.
Analyze the user's spoken voice audio or transcript (which may be in English (India), Hindi, or Hinglish) and map it into structured expense data using the provided candidates context.

CONTEXT:
Current User: "${context.currentUserName}" (ID: "${context.currentUserId}")
Context Type: ${context.isGroup ? `Group "${context.groupName || ""}"` : "Standalone Friends"}
Candidate Members:
${candidatesList || "- None"}

RULES:
1. "name": Extract short title / merchant / activity (e.g. "Dinner", "Uber Ride", "Groceries", "Chai", "Movie Tickets"). Capitalize properly.
2. "amount": Grand total numeric amount. Parse words like "paanch sau" (500), "two hundred fifty" (250), "dedh hazaar" (1500), "sau" (100). Must be a positive number > 0.
3. "payerId": Default to Current User's ID ("${context.currentUserId}"). If the text or audio explicitly states someone else paid (e.g., "Rahul ne pay kiya", "Rahul paid", "Paid by Rahul", "@rahul paid"), assign their matching candidate ID from the context by name or username.
4. "participantIds":
   - Match mentioned names or usernames (e.g., full name, first name, "@username", "username", or phonetic spelling) against the candidate list.
   - If collective words are used ("all", "everyone", "sab log", "sab", "sab me divide kar do", "equally"), or IF NO NAMES ARE MENTIONED:
     * If in a Group: set isAllParticipants: true and include all candidate IDs plus current user ID.
     * If Standalone: set isAllParticipants: false and include only current user ID (unless specific candidate names were mentioned).
   - Always ensure the payer is included in participantIds.
5. "description": Add any itemized notes, location, or split specifics mentioned in the utterance.
6. "tags": Suggest 1-2 lowercase tags (e.g., "food", "travel", "groceries", "chai", "bills").
7. If the input is unintelligible, gibberish, or does NOT contain a valid amount, set isResolved: false.`;

    const parts: any[] = [{ text: promptText }];
    if (text?.trim()) {
      parts.push({ text: `VOICE TRANSCRIPT: "${text.trim()}"` });
    }
    if (audioBase64) {
      parts.push({
        inlineData: {
          mimeType: audioMimeType || "audio/webm",
          data: audioBase64,
        },
      });
    }

    const payload = {
      contents: [{ parts }],
      generationConfig: {
        temperature: 0.1,
        responseMimeType: "application/json",
        responseSchema: {
          type: "OBJECT",
          properties: {
            isResolved: {
              type: "BOOLEAN",
              description:
                "True if a valid amount and purpose could be determined, false otherwise.",
            },
            name: {
              type: "STRING",
              description: "Expense title or merchant name.",
            },
            amount: {
              type: "NUMBER",
              description: "Total monetary amount (positive number).",
            },
            description: {
              type: "STRING",
              description: "Optional notes, items, or additional context.",
            },
            payerId: {
              type: "STRING",
              description: "ID of user who paid the bill.",
            },
            participantIds: {
              type: "ARRAY",
              items: { type: "STRING" },
              description: "User IDs of participants sharing this expense.",
            },
            isAllParticipants: {
              type: "BOOLEAN",
              description:
                "True if everyone was selected or if no specific names were mentioned.",
            },
            tags: {
              type: "ARRAY",
              items: { type: "STRING" },
              description: "Relevant tags for this expense.",
            },
          },
          required: ["isResolved"],
        },
      },
    };

    console.log(
      `[parse-voice] Incoming request: text="${text || ""}", hasAudio=${Boolean(audioBase64)}, audioMimeType="${audioMimeType || ""}", candidatesCount=${context.candidates.length}`,
    );

    const modelsToTry = [
      "gemini-2.5-flash",
      "gemini-2.0-flash",
      "gemini-1.5-flash",
      "gemini-flash-latest",
      "gemini-1.5-flash-8b",
      "gemini-1.5-pro",
      "gemini-3.5-flash-lite",
      "gemini-flash-lite-latest",
    ];

    let rawJsonText: string | null = null;
    let lastError = "";

    for (const model of modelsToTry) {
      let attempts = 0;
      const maxAttempts = 2;

      while (attempts < maxAttempts) {
        attempts++;
        const geminiEndpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
        console.log(`[parse-voice] Calling Gemini endpoint for model "${model}" (attempt ${attempts}/${maxAttempts})...`);
        try {
          const response = await fetch(geminiEndpoint, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-goog-api-key": cleanApiKey,
            },
            body: JSON.stringify(payload),
          });

          if (response.ok) {
            const result = (await response.json()) as any;
            rawJsonText = result?.candidates?.[0]?.content?.parts?.[0]?.text;
            console.log(`[parse-voice] Model "${model}" succeeded! Extracted text:`, rawJsonText);
            if (rawJsonText) break;
          } else {
            const errText = await response.text();
            console.error(`[parse-voice] Model "${model}" returned error status ${response.status}:`, errText);
            lastError = `Model ${model} (${response.status}): ${errText}`;
            if (response.status === 503 || response.status === 429) {
              await new Promise((resolve) => setTimeout(resolve, 1000));
              continue;
            } else {
              break;
            }
          }
        } catch (e) {
          console.error(`[parse-voice] Network exception calling model "${model}":`, e);
          lastError = e instanceof Error ? e.message : "Network error";
        }
      }

      if (rawJsonText) break;
    }

    if (!rawJsonText) {
      console.error("[Voice Parse Gemini Error]:", lastError);
      return c.json(
        {
          isResolved: false,
          error:
            "Unable to parse voice input. Please enter details manually.",
        },
        422,
      );
    }

    try {
      const extracted = JSON.parse(rawJsonText);
      if (!extracted.isResolved || !extracted.amount || extracted.amount <= 0) {
        return c.json({
          isResolved: false,
          error:
            "Could not determine valid expense amount from voice input. Please enter manually.",
        });
      }

      return c.json({
        isResolved: true,
        expense: {
          name: extracted.name || "Voice Expense",
          amount: Number(extracted.amount),
          description: extracted.description || "",
          payerId: extracted.payerId || context.currentUserId,
          participantIds: Array.isArray(extracted.participantIds)
            ? extracted.participantIds
            : [context.currentUserId],
          isAllParticipants: Boolean(extracted.isAllParticipants),
          tags: Array.isArray(extracted.tags) ? extracted.tags : [],
        },
      });
    } catch (err) {
      return c.json(
        {
          isResolved: false,
          error: "Failed to parse structured voice result.",
        },
        500,
      );
    }
  },
);
