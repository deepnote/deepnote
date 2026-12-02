// @vitest-environment jsdom
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { STATIC_FILES_APP_PICK_START_MESSAGE, STATIC_FILES_APP_PREVIEW_REQUEST_MESSAGE } from './protocol'

const domToBlob = vi.hoisted(() => vi.fn<() => Promise<Blob>>())
vi.mock('modern-screenshot', () => ({ domToBlob }))

describe('answerPreviewRequests', () => {
  const shell = document.createElement('iframe')
  const channels: MessageChannel[] = []

  beforeAll(async () => {
    document.body.append(shell)
    // jsdom has no FontFaceSet.
    Object.defineProperty(document, 'fonts', { configurable: true, value: { ready: Promise.resolve() } })
    // The client answers only inside a frame, and jsdom's window is its own parent.
    vi.spyOn(window, 'parent', 'get').mockReturnValue(shell.contentWindow as Window)
    const { answerPreviewRequests } = await import('./preview-capture')
    answerPreviewRequests()
  })

  afterAll(() => {
    for (const channel of channels) {
      channel.port1.close()
      channel.port2.close()
    }
    vi.restoreAllMocks()
  })

  function requestFromShell(data: unknown) {
    const channel = new MessageChannel()
    channels.push(channel)
    const replies: unknown[] = []
    channel.port2.onmessage = event => replies.push(event.data)
    window.dispatchEvent(new MessageEvent('message', { data, source: shell.contentWindow, ports: [channel.port1] }))
    return replies
  }

  it('answers a preview request from the shell and ignores its other messages', async () => {
    domToBlob.mockResolvedValue(new Blob(['png'], { type: 'image/png' }))

    const ignored = requestFromShell({ type: STATIC_FILES_APP_PICK_START_MESSAGE })
    const answered = requestFromShell({ type: STATIC_FILES_APP_PREVIEW_REQUEST_MESSAGE })
    await vi.waitFor(() => expect(answered).toHaveLength(1))

    expect(domToBlob).toHaveBeenCalledTimes(1)
    expect(ignored).toEqual([])
  })
})
