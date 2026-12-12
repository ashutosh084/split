import type { Bindings } from "../types";
import { sendEmail } from "./email";
import {
  buildWelcomeEmail,
  buildExpenseAddedEmail,
  buildExpenseAssignedToGroupEmail,
  buildFriendRequestEmail,
  buildFriendAcceptedEmail,
  buildFriendRejectedEmail,
  buildUserBlockedEmail,
  buildGroupJoinedEmail,
} from "./email-templates";

/**
 * Sends a welcome email when a user account is first registered (via password or OAuth).
 */
export async function sendWelcomeNotification(
  env: Bindings,
  user: { name: string; email: string },
): Promise<void> {
  const appUrl = env.CORS_ORIGIN || "https://split.asphome.in";
  const { subject, html } = buildWelcomeEmail({
    name: user.name,
    appUrl,
  });

  await sendEmail(
    {
      to: { address: user.email, name: user.name },
      subject,
      htmlBody: html,
    },
    env,
  );
}

/**
 * Sends notifications to all split participants (excluding payer) when an expense is recorded.
 */
export async function notifyExpenseAdded(
  db: D1Database,
  env: Bindings,
  expense: {
    name: string;
    amount: number;
    payerId: string;
    groupId?: string;
  },
  splits: Array<{ userId: string; amountOwed: number }>,
): Promise<void> {
  const recipientSplits = splits.filter(
    (s) => s.userId !== expense.payerId && s.amountOwed > 0,
  );

  if (recipientSplits.length === 0) return;

  const appUrl = env.CORS_ORIGIN || "https://split.asphome.in";

  // 1. Fetch payer details
  const payer = await db
    .prepare("SELECT name FROM Users WHERE id = ?")
    .bind(expense.payerId)
    .first<{ name: string }>();

  const payerName = payer?.name || "A friend";

  // 2. Fetch group name if applicable
  let groupName: string | undefined;
  if (expense.groupId) {
    const group = await db
      .prepare("SELECT name FROM Groups WHERE id = ?")
      .bind(expense.groupId)
      .first<{ name: string }>();
    groupName = group?.name;
  }

  // 3. Batch-fetch recipient user info
  const recipientIds = recipientSplits.map((s) => s.userId);
  const placeholders = recipientIds.map(() => "?").join(",");
  const usersResult = await db
    .prepare(
      `SELECT id, name, email FROM Users WHERE id IN (${placeholders})`,
    )
    .bind(...recipientIds)
    .all<{ id: string; name: string; email: string }>();

  const users = usersResult.results || [];

  // 4. Send personalized email to each participant
  const promises = users.map((user) => {
    const split = recipientSplits.find((s) => s.userId === user.id);
    if (!split) return Promise.resolve();

    const { subject, html } = buildExpenseAddedEmail({
      recipientName: user.name,
      payerName,
      expenseName: expense.name,
      totalAmount: expense.amount,
      yourShare: split.amountOwed,
      groupName,
      appUrl,
    });

    return sendEmail(
      {
        to: { address: user.email, name: user.name },
        subject,
        htmlBody: html,
      },
      env,
    );
  });

  await Promise.allSettled(promises);
}

/**
 * Sends notifications to expense participants (excluding the actor) when an existing
 * standalone expense is assigned to a group.
 */
export async function notifyExpenseAssignedToGroup(
  db: D1Database,
  env: Bindings,
  params: {
    expenseName: string;
    amount: number;
    groupName: string;
    actorUserId: string;
    participantUserIds: string[];
  },
): Promise<void> {
  const recipientIds = Array.from(new Set(params.participantUserIds)).filter(
    (id) => id !== params.actorUserId,
  );
  if (recipientIds.length === 0) return;

  const appUrl = env.CORS_ORIGIN || "https://split.asphome.in";

  const actor = await db
    .prepare("SELECT name FROM Users WHERE id = ?")
    .bind(params.actorUserId)
    .first<{ name: string }>();
  const actorName = actor?.name || "A group member";

  const placeholders = recipientIds.map(() => "?").join(",");
  const usersResult = await db
    .prepare(
      `SELECT id, name, email FROM Users WHERE id IN (${placeholders})`,
    )
    .bind(...recipientIds)
    .all<{ id: string; name: string; email: string }>();

  const users = usersResult.results || [];
  const promises = users.map((user) => {
    const { subject, html } = buildExpenseAssignedToGroupEmail({
      recipientName: user.name,
      actorName,
      expenseName: params.expenseName,
      totalAmount: params.amount,
      groupName: params.groupName,
      appUrl,
    });
    return sendEmail(
      {
        to: { address: user.email, name: user.name },
        subject,
        htmlBody: html,
      },
      env,
    );
  });

  await Promise.allSettled(promises);
}

/**
 * Sends a notification to the recipient of a friend request.
 */
export async function sendFriendRequestNotification(
  db: D1Database,
  env: Bindings,
  params: {
    toName: string;
    toEmail: string;
    fromUserId: string;
  },
): Promise<void> {
  const { toName, toEmail, fromUserId } = params;
  const appUrl = env.CORS_ORIGIN || "https://split.asphome.in";

  const sender = await db
    .prepare("SELECT name, email FROM Users WHERE id = ?")
    .bind(fromUserId)
    .first<{ name: string; email: string }>();

  if (!sender) return;

  const { subject, html } = buildFriendRequestEmail({
    recipientName: toName,
    fromName: sender.name,
    fromEmail: sender.email,
    appUrl,
  });

  await sendEmail(
    {
      to: { address: toEmail, name: toName },
      subject,
      htmlBody: html,
    },
    env,
  );
}

/**
 * Sends a notification to the original sender of a friend request when it is accepted.
 */
export async function sendFriendAcceptedNotification(
  db: D1Database,
  env: Bindings,
  params: {
    originalSenderUserId: string;
    accepterUserId: string;
  },
): Promise<void> {
  const { originalSenderUserId, accepterUserId } = params;
  const appUrl = env.CORS_ORIGIN || "https://split.asphome.in";

  const usersResult = await db
    .prepare(
      "SELECT id, name, email FROM Users WHERE id IN (?, ?)",
    )
    .bind(originalSenderUserId, accepterUserId)
    .all<{ id: string; name: string; email: string }>();

  const users = usersResult.results || [];
  const sender = users.find((u) => u.id === originalSenderUserId);
  const accepter = users.find((u) => u.id === accepterUserId);

  if (!sender || !accepter) return;

  const { subject, html } = buildFriendAcceptedEmail({
    recipientName: sender.name,
    accepterName: accepter.name,
    appUrl,
  });

  await sendEmail(
    {
      to: { address: sender.email, name: sender.name },
      subject,
      htmlBody: html,
    },
    env,
  );
}

/**
 * Sends a notification to the original sender of a friend request when it is rejected.
 */
export async function sendFriendRejectedNotification(
  db: D1Database,
  env: Bindings,
  params: {
    originalSenderUserId: string;
    rejecterUserId: string;
  },
): Promise<void> {
  const { originalSenderUserId, rejecterUserId } = params;
  const appUrl = env.CORS_ORIGIN || "https://split.asphome.in";

  const usersResult = await db
    .prepare(
      "SELECT id, name, email FROM Users WHERE id IN (?, ?)",
    )
    .bind(originalSenderUserId, rejecterUserId)
    .all<{ id: string; name: string; email: string }>();

  const users = usersResult.results || [];
  const sender = users.find((u) => u.id === originalSenderUserId);
  const rejecter = users.find((u) => u.id === rejecterUserId);

  if (!sender || !rejecter) return;

  const { subject, html } = buildFriendRejectedEmail({
    recipientName: sender.name,
    rejecterName: rejecter.name,
    appUrl,
  });

  await sendEmail(
    {
      to: { address: sender.email, name: sender.name },
      subject,
      htmlBody: html,
    },
    env,
  );
}

/**
 * Sends a notification to a user when their account is blocked by an administrator.
 */
export async function sendUserBlockedNotification(
  env: Bindings,
  params: {
    name: string;
    email: string;
  },
): Promise<void> {
  const { name, email } = params;
  const appUrl = env.CORS_ORIGIN || "https://split.asphome.in";

  const { subject, html } = buildUserBlockedEmail({
    name,
    appUrl,
  });

  await sendEmail(
    {
      to: { address: email, name },
      subject,
      htmlBody: html,
    },
    env,
  );
}

/**
 * Sends notifications to members added to a group (excluding the user who created/added them).
 */
export async function notifyGroupMembersAdded(
  db: D1Database,
  env: Bindings,
  params: {
    groupId: string;
    groupName: string;
    addedByUserId: string;
    memberUserIds: string[];
  },
): Promise<void> {
  const { groupName, addedByUserId, memberUserIds } = params;
  const recipientUserIds = memberUserIds.filter((id) => id !== addedByUserId);
  if (recipientUserIds.length === 0) return;

  const appUrl = env.CORS_ORIGIN || "https://split.asphome.in";

  // 1. Fetch user who added them
  const adder = await db
    .prepare("SELECT name FROM Users WHERE id = ?")
    .bind(addedByUserId)
    .first<{ name: string }>();

  const addedByName = adder?.name || "A friend";

  // 2. Batch-fetch recipient user details
  const placeholders = recipientUserIds.map(() => "?").join(",");
  const usersResult = await db
    .prepare(
      `SELECT id, name, email FROM Users WHERE id IN (${placeholders})`,
    )
    .bind(...recipientUserIds)
    .all<{ id: string; name: string; email: string }>();

  const users = usersResult.results || [];

  // 3. Dispatch emails
  const promises = users.map((user) => {
    const { subject, html } = buildGroupJoinedEmail({
      recipientName: user.name,
      addedByName,
      groupName,
      appUrl,
    });

    return sendEmail(
      {
        to: { address: user.email, name: user.name },
        subject,
        htmlBody: html,
      },
      env,
    );
  });

  await Promise.allSettled(promises);
}


