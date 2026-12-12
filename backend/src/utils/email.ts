import type { Bindings } from "../types";

export interface EmailRecipient {
  address: string;
  name: string;
}

export interface SendEmailParams {
  to: EmailRecipient;
  subject: string;
  htmlBody: string;
}

/**
 * Sends a transactional email using ZeptoMail's HTTP REST API.
 * If ZEPTOMAIL_API_KEY is not configured, logs a dry-run message and succeeds.
 * Never throws exceptions, preventing email delivery issues from failing HTTP requests.
 */
export async function sendEmail(
  params: SendEmailParams,
  env: Bindings,
): Promise<void> {
  const { to, subject, htmlBody } = params;

  if (!env.ZEPTOMAIL_API_KEY) {
    console.log(
      `[EMAIL-DRY] ZeptoMail key not configured. Would send "${subject}" to ${to.address} (${to.name})`,
    );
    return;
  }

  const fromAddress =
    env.ZEPTOMAIL_FROM_ADDRESS || "split@asphome.in";
  const apiUrl =
    env.ZEPTOMAIL_API_URL || "https://cpaas.zoho.in/v1.1/email";

  const rawKey = env.ZEPTOMAIL_API_KEY.trim();
  const authHeader = rawKey.startsWith("Zoho-enczapikey ")
    ? rawKey
    : `Zoho-enczapikey ${rawKey}`;

  const payload = {
    from: {
      address: fromAddress,
      name: "Split",
    },
    to: [
      {
        email_address: {
          address: to.address,
          name: to.name,
        },
      },
    ],
    subject,
    htmlbody: htmlBody,
  };

  try {
    const res = await fetch(apiUrl, {
      method: "POST",
      headers: {
        Authorization: authHeader,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(payload),
    });

    if (!res.ok) {
      const errText = await res.text();
      console.error(
        `[EMAIL] Failed to send "${subject}" to ${to.address} [HTTP ${res.status}]: ${errText}`,
      );
    } else {
      console.log(`[EMAIL] Successfully sent "${subject}" to ${to.address}`);
    }
  } catch (err) {
    console.error(`[EMAIL] Error sending to ${to.address}:`, err);
  }
}
