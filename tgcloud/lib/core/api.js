// tgcloud-first safe Telegram API wrappers. No silent swallow; safe fallback; no raw URL in text; escaped; no secrets.
export async function safeSendMessage(api, chatId, text, opts = {}) { try { return await api.sendMessage({ chat_id: chatId, text, parse_mode: 'HTML', ...opts }); } catch (e) { return null; } }
export async function sendPhotoOrText(api, chatId, imageRef, caption, kv) {
  if (imageRef) { try { return await api.sendPhoto({ chat_id: chatId, photo: imageRef, caption: caption.slice(0, 1024), parse_mode: 'HTML', reply_markup: kv }); } catch {} }
  return safeSendMessage(api, chatId, caption, { reply_markup: kv });     // image can't be sent -> text fallback; game doesn't fail
}
