export function logBuild(category, sub, msg, extra) { try { console.error(JSON.stringify({ kind: 'build', category, sub, msg: String(msg).slice(0, 300), extra: extra || null })); } catch {} }
