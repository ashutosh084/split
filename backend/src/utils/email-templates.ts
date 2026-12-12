/**
 * HTML email templates matching Split's tactical terminal design language.
 */

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

interface TemplateOptions {
  heading: string;
  bodyHtml: string;
  cta?: {
    label: string;
    url: string;
  };
}

function buildTemplate({ heading, bodyHtml, cta }: TemplateOptions): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Split Notification</title>
</head>
<body style="margin:0; padding:0; background-color:#070b07; font-family:'Courier New', Courier, monospace; color:#a0c4a0;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#070b07;">
    <tr>
      <td align="center" style="padding: 24px 12px;">
        <table role="presentation" width="100%" style="max-width:560px; background-color:#0d140e; border:1px solid #1c3320; border-spacing:0; padding: 24px 20px;">
          <!-- Header -->
          <tr>
            <td style="border-bottom:1px solid #1c3320; padding-bottom:16px;">
              <table width="100%" cellspacing="0" cellpadding="0">
                <tr>
                  <td>
                    <span style="color:#00ff88; font-size:18px; font-weight:bold; letter-spacing:0.18em; text-transform:uppercase;">
                      [ SPLIT ]
                    </span>
                  </td>
                  <td align="right">
                    <span style="color:#4a6a4a; font-size:10px; letter-spacing:0.12em; text-transform:uppercase;">
                      EXPENSE_MGR v1.0
                    </span>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Heading -->
          <tr>
            <td style="padding-top:20px; padding-bottom:12px;">
              <h2 style="color:#88ffbb; font-size:13px; font-weight:bold; letter-spacing:0.18em; text-transform:uppercase; margin:0;">
                ${heading}
              </h2>
            </td>
          </tr>

          <!-- Body Content -->
          <tr>
            <td style="font-size:13px; line-height:1.65; color:#a0c4a0; padding-bottom:20px;">
              ${bodyHtml}
            </td>
          </tr>

          <!-- CTA Button -->
          ${
            cta
              ? `<tr>
            <td style="padding-bottom:24px;">
              <a href="${escapeHtml(cta.url)}"
                 target="_blank"
                 style="display:inline-block; padding:10px 22px; background-color:#0d2d0d; border:1px solid #00ff88; color:#00ff88; text-decoration:none; font-family:'Courier New', Courier, monospace; font-size:12px; font-weight:bold; letter-spacing:0.15em; text-transform:uppercase;">
                ${escapeHtml(cta.label)}
              </a>
            </td>
          </tr>`
              : ""
          }

          <!-- Footer -->
          <tr>
            <td style="border-top:1px solid #1c3320; padding-top:16px; color:#4a6a4a; font-size:10px; letter-spacing:0.12em; text-transform:uppercase;">
              Split — Tactical Expense Manager &bull; Automatic System Notification
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

export function buildWelcomeEmail(params: {
  name: string;
  appUrl: string;
}): { subject: string; html: string } {
  const { name, appUrl } = params;
  return {
    subject: `Welcome to Split, ${name}!`,
    html: buildTemplate({
      heading: "[ WELCOME TO SPLIT ]",
      bodyHtml: `
        <p style="margin:0 0 12px;">Hello <strong>${escapeHtml(name)}</strong>,</p>
        <p style="margin:0 0 16px;">Your account is ready. You can now effortlessly track shared expenses, split bills, and stay on top of balances with friends and groups.</p>
        <div style="background-color:#061007; border:1px solid #182e1c; padding:14px; margin-bottom:16px; font-size:12px; color:#68d391;">
          <div style="margin-bottom:6px;">&bull; Add friends and organize groups</div>
          <div style="margin-bottom:6px;">&bull; Record expenses with flexible splits</div>
          <div style="margin-bottom:6px;">&bull; Scan physical bills & receipts with AI</div>
          <div>&bull; Real-time net balance calculations</div>
        </div>
        <p style="margin:0;">Click below to launch your terminal dashboard.</p>
      `,
      cta: {
        label: "[ OPEN SPLIT ]",
        url: appUrl,
      },
    }),
  };
}

export function buildExpenseAddedEmail(params: {
  recipientName: string;
  payerName: string;
  expenseName: string;
  totalAmount: number;
  yourShare: number;
  groupName?: string;
  appUrl: string;
}): { subject: string; html: string } {
  const {
    recipientName,
    payerName,
    expenseName,
    totalAmount,
    yourShare,
    groupName,
    appUrl,
  } = params;

  const formattedTotal = totalAmount.toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  const formattedShare = yourShare.toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

  return {
    subject: `${payerName} recorded "${expenseName}" — your share: ₹${formattedShare}`,
    html: buildTemplate({
      heading: "[ NEW EXPENSE RECORDED ]",
      bodyHtml: `
        <p style="margin:0 0 12px;">Hello <strong>${escapeHtml(recipientName)}</strong>,</p>
        <p style="margin:0 0 16px;"><strong>${escapeHtml(payerName)}</strong> recorded a new expense involving you:</p>
        <div style="background-color:#061007; border:1px solid #182e1c; padding:14px; margin-bottom:16px;">
          <table width="100%" cellspacing="0" cellpadding="4" style="font-size:12px; font-family:'Courier New', Courier, monospace;">
            <tr>
              <td style="color:#718096; width:120px;">EXPENSE:</td>
              <td style="color:#e2e8f0; font-weight:bold;">${escapeHtml(expenseName)}</td>
            </tr>
            <tr>
              <td style="color:#718096;">TOTAL AMOUNT:</td>
              <td style="color:#e2e8f0;">₹${formattedTotal}</td>
            </tr>
            <tr>
              <td style="color:#718096;">YOUR SHARE:</td>
              <td style="color:#00ff88; font-weight:bold; font-size:14px;">₹${formattedShare}</td>
            </tr>
            ${
              groupName
                ? `<tr>
              <td style="color:#718096;">GROUP:</td>
              <td style="color:#cbd5e0;">${escapeHtml(groupName)}</td>
            </tr>`
                : ""
            }
          </table>
        </div>
        <p style="margin:0;">Open Split to view details or settle up.</p>
      `,
      cta: {
        label: "[ VIEW IN SPLIT ]",
        url: appUrl,
      },
    }),
  };
}

export function buildExpenseAssignedToGroupEmail(params: {
  recipientName: string;
  actorName: string;
  expenseName: string;
  totalAmount: number;
  groupName: string;
  appUrl: string;
}): { subject: string; html: string } {
  const {
    recipientName,
    actorName,
    expenseName,
    totalAmount,
    groupName,
    appUrl,
  } = params;

  const formattedTotal = totalAmount.toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

  return {
    subject: `"${expenseName}" assigned to group "${groupName}"`,
    html: buildTemplate({
      heading: "[ EXPENSE ASSIGNED TO GROUP ]",
      bodyHtml: `
        <p style="margin:0 0 12px;">Hello <strong>${escapeHtml(recipientName)}</strong>,</p>
        <p style="margin:0 0 16px;"><strong>${escapeHtml(actorName)}</strong> assigned an existing expense to a group:</p>
        <div style="background-color:#061007; border:1px solid #182e1c; padding:14px; margin-bottom:16px;">
          <table width="100%" cellspacing="0" cellpadding="4" style="font-size:12px; font-family:'Courier New', Courier, monospace;">
            <tr>
              <td style="color:#718096; width:120px;">EXPENSE:</td>
              <td style="color:#e2e8f0; font-weight:bold;">${escapeHtml(expenseName)}</td>
            </tr>
            <tr>
              <td style="color:#718096;">TOTAL AMOUNT:</td>
              <td style="color:#e2e8f0;">₹${formattedTotal}</td>
            </tr>
            <tr>
              <td style="color:#718096;">GROUP:</td>
              <td style="color:#00ff88; font-weight:bold;">${escapeHtml(groupName)}</td>
            </tr>
          </table>
        </div>
        <p style="margin:0;">Open Split to view the group ledger.</p>
      `,
      cta: {
        label: "[ VIEW IN SPLIT ]",
        url: appUrl,
      },
    }),
  };
}

export function buildFriendRequestEmail(params: {
  recipientName: string;
  fromName: string;
  fromEmail: string;
  appUrl: string;
}): { subject: string; html: string } {
  const { recipientName, fromName, fromEmail, appUrl } = params;

  return {
    subject: `${fromName} sent you a friend request on Split`,
    html: buildTemplate({
      heading: "[ FRIEND REQUEST RECEIVED ]",
      bodyHtml: `
        <p style="margin:0 0 12px;">Hello <strong>${escapeHtml(recipientName)}</strong>,</p>
        <p style="margin:0 0 16px;"><strong>${escapeHtml(fromName)}</strong> (<span style="color:#00ff88;">${escapeHtml(fromEmail)}</span>) wants to connect with you on Split.</p>
        <p style="margin:0 0 16px;">Once connected, you can easily split bills, share group expenses, and track balances together.</p>
        <p style="margin:0;">Click below to review and accept the friend request.</p>
      `,
      cta: {
        label: "[ REVIEW REQUEST ]",
        url: appUrl,
      },
    }),
  };
}

export function buildFriendAcceptedEmail(params: {
  recipientName: string;
  accepterName: string;
  appUrl: string;
}): { subject: string; html: string } {
  const { recipientName, accepterName, appUrl } = params;

  return {
    subject: `${accepterName} accepted your friend request on Split`,
    html: buildTemplate({
      heading: "[ FRIEND REQUEST ACCEPTED ]",
      bodyHtml: `
        <p style="margin:0 0 12px;">Hello <strong>${escapeHtml(recipientName)}</strong>,</p>
        <p style="margin:0 0 16px;"><strong>${escapeHtml(accepterName)}</strong> has accepted your friend request on Split.</p>
        <p style="margin:0 0 16px;">You are now connected and can immediately start recording shared expenses.</p>
      `,
      cta: {
        label: "[ OPEN SPLIT ]",
        url: appUrl,
      },
    }),
  };
}

export function buildFriendRejectedEmail(params: {
  recipientName: string;
  rejecterName: string;
  appUrl: string;
}): { subject: string; html: string } {
  const { recipientName, rejecterName, appUrl } = params;

  return {
    subject: `Your friend request was declined on Split`,
    html: buildTemplate({
      heading: "[ FRIEND REQUEST DECLINED ]",
      bodyHtml: `
        <p style="margin:0 0 12px;">Hello <strong>${escapeHtml(recipientName)}</strong>,</p>
        <p style="margin:0 0 16px;"><strong>${escapeHtml(rejecterName)}</strong> has declined your friend request on Split.</p>
        <p style="margin:0 0 16px;">You can search and connect with other friends by logging into your dashboard.</p>
      `,
      cta: {
        label: "[ OPEN SPLIT ]",
        url: appUrl,
      },
    }),
  };
}

export function buildUserBlockedEmail(params: {
  name: string;
  appUrl: string;
}): { subject: string; html: string } {
  const { name } = params;

  return {
    subject: `Account Notice: Your Split account has been suspended`,
    html: buildTemplate({
      heading: "[ ACCOUNT SUSPENDED ]",
      bodyHtml: `
        <p style="margin:0 0 12px;">Hello <strong>${escapeHtml(name)}</strong>,</p>
        <p style="margin:0 0 16px;">Your Split account has been <span style="color:#f87171; font-weight:bold;">suspended</span> by a system administrator.</p>
        <div style="background-color:#140808; border:1px solid #3d1414; padding:14px; margin-bottom:16px; font-size:12px; color:#fca5a5;">
          <div style="margin-bottom:6px;">&bull; You can no longer log in or perform actions on Split.</div>
          <div style="margin-bottom:6px;">&bull; Existing expense records and financial settlements remain intact.</div>
          <div>&bull; If you believe this action was taken in error, please contact your administrator.</div>
        </div>
        <p style="margin:0; font-size:11px; color:#718096;">This is an automated administrative notification.</p>
      `,
    }),
  };
}

export function buildGroupJoinedEmail(params: {
  recipientName: string;
  addedByName: string;
  groupName: string;
  appUrl: string;
}): { subject: string; html: string } {
  const { recipientName, addedByName, groupName, appUrl } = params;

  return {
    subject: `${addedByName} added you to the group "${groupName}" on Split`,
    html: buildTemplate({
      heading: "[ ADDED TO GROUP ]",
      bodyHtml: `
        <p style="margin:0 0 12px;">Hello <strong>${escapeHtml(recipientName)}</strong>,</p>
        <p style="margin:0 0 16px;"><strong>${escapeHtml(addedByName)}</strong> has added you to the group <span style="color:#00ff88; font-weight:bold;">${escapeHtml(groupName)}</span> on Split.</p>
        <p style="margin:0 0 16px;">You can now view shared group expenses, track balances, and split group bills together.</p>
        <p style="margin:0;">Click below to launch your group dashboard.</p>
      `,
      cta: {
        label: "[ VIEW GROUP ]",
        url: appUrl,
      },
    }),
  };
}


