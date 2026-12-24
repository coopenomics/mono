// Чтение писем стенда из Mailpit (коды подтверждения почты и ссылки восстановления).
// Стенд пишет письма в контейнер mailpit (127.0.0.1:8025), сценарии читают их как пайщик.

const MAILPIT_URL = (process.env.MAILPIT_URL || 'http://127.0.0.1:8025').replace(/\/+$/, '');

async function messagesFor(to) {
  const res = await fetch(
    `${MAILPIT_URL}/api/v1/search?query=${encodeURIComponent(`to:"${to}"`)}&limit=30`,
  );
  if (!res.ok) return [];
  const data = await res.json().catch(() => null);
  return Array.isArray(data?.messages) ? data.messages : [];
}

/**
 * Ждёт письмо на `to`, в тексте или html которого встречается `contains`,
 * и возвращает его содержимое. Полезно, когда нужно показать/извлечь ссылку.
 */
export async function waitForMail(to, contains, { timeoutMs = 90_000, intervalMs = 1_500 } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const messages = await messagesFor(to);
    for (const m of messages) {
      const id = m.ID || m.id;
      if (!id) continue;
      const res = await fetch(`${MAILPIT_URL}/api/v1/message/${id}`);
      if (!res.ok) continue;
      const full = await res.json().catch(() => null);
      const mail = {
        id,
        subject: String(full?.Subject ?? ''),
        text: String(full?.Text ?? ''),
        html: String(full?.HTML ?? ''),
      };
      const haystack = `${mail.text}\n${mail.html}`;
      if (haystack.includes(contains)) return mail;
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(`письмо на ${to} с «${contains}» не пришло за ${timeoutMs}мс`);
}

/** Шестизначный код подтверждения из письма (берём первое вхождение). */
export async function codeFromMail(to, { timeoutMs = 90_000 } = {}) {
  const mail = await waitForMail(to, '', { timeoutMs }).catch(async () => {
    // Если в письме нет строки-маркера, ждём любое письмо на адрес.
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const msgs = await messagesFor(to);
      if (msgs.length) {
        const res = await fetch(`${MAILPIT_URL}/api/v1/message/${msgs[0].ID || msgs[0].id}`);
        if (res.ok) {
          const full = await res.json();
          return { text: String(full.Text ?? ''), html: String(full.HTML ?? ''), subject: String(full.Subject ?? '') };
        }
      }
      await new Promise((r) => setTimeout(r, 1_500));
    }
    throw new Error(`письмо на ${to} не пришло за ${timeoutMs}мс`);
  });
  const haystack = `${mail.text}\n${mail.html}`;
  const m = haystack.match(/\b(\d{6})\b/);
  if (!m) throw new Error(`в письме на ${to} не найден шестизначный код`);
  return m[1];
}

/** Токен восстановления из ссылки /auth/recover/<token> в письме. */
export async function recoveryTokenFromMail(to, { timeoutMs = 90_000 } = {}) {
  const mail = await waitForMail(to, '/auth/recover/', { timeoutMs });
  const haystack = `${mail.text}\n${mail.html}`;
  const m = haystack.match(/\/auth\/recover\/([A-Za-z0-9_\-.~%]+)/);
  if (!m) throw new Error(`в письме на ${to} нет ссылки восстановления`);
  return decodeURIComponent(m[1]);
}
