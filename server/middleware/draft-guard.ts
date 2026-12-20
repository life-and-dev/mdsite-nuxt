import { defineEventHandler, getRequestURL, sendNoContent } from 'h3'

export default defineEventHandler((event): void => {
  const pathname = getRequestURL(event).pathname.replace(/%[0-9a-f]{2}/gi, (byte) =>
    String.fromCharCode(parseInt(byte.slice(1), 16)),
  )
  const filename = pathname.replace(/\/+$/, '').split('/').pop()

  if (filename?.endsWith('.draft.md')) {
    sendNoContent(event, 403)
  }
})
