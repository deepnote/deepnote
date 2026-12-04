// @vitest-environment jsdom
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { STATIC_FILES_APP_PICK_START_MESSAGE, STATIC_FILES_APP_PREVIEW_REQUEST_MESSAGE } from './protocol'

const SHELL_ORIGIN = 'https://deepnote.test'

const domToBlob = vi.hoisted(() => vi.fn<() => Promise<Blob>>())
vi.mock('modern-screenshot', () => ({ domToBlob }))

describe('answerPreviewRequests', () => {
  const shell = document.createElement('iframe')
  const channels: MessageChannel[] = []

  beforeAll(async () => {
    // The client reads the shell's origin from the script that loads it.
    const script = document.createElement('script')
    script.src = `${SHELL_ORIGIN}/static/app-client/v1.js`
    Object.defineProperty(document, 'currentScript', { value: script, configurable: true })
    document.body.append(shell)
    // jsdom has no FontFaceSet.
    Object.defineProperty(document, 'fonts', { configurable: true, value: { ready: Promise.resolve() } })
    if (shell.contentWindow == null) {
      throw new Error('iframe contentWindow is null')
    }
    // The client answers only inside a frame, and jsdom's window is its own parent.
    vi.spyOn(window, 'parent', 'get').mockReturnValue(shell.contentWindow)
    const { answerPreviewRequests } = await import('./preview-capture')
    answerPreviewRequests()
  })

  beforeEach(() => {
    domToBlob.mockReset()
    domToBlob.mockResolvedValue(new Blob(['png'], { type: 'image/png' }))
  })

  afterAll(() => {
    for (const channel of channels) {
      channel.port1.close()
      channel.port2.close()
    }
    vi.restoreAllMocks()
  })

  function requestFromParent(data: unknown, origin = SHELL_ORIGIN) {
    const channel = new MessageChannel()
    channels.push(channel)
    const replies: unknown[] = []
    channel.port2.onmessage = event => replies.push(event.data)
    window.dispatchEvent(
      new MessageEvent('message', { data, origin, source: shell.contentWindow, ports: [channel.port1] })
    )
    return replies
  }

  it('answers a preview request from the shell and ignores its other messages', async () => {
    const ignored = requestFromParent({ type: STATIC_FILES_APP_PICK_START_MESSAGE })
    const answered = requestFromParent({ type: STATIC_FILES_APP_PREVIEW_REQUEST_MESSAGE })
    await vi.waitFor(() => expect(answered).toHaveLength(1))

    expect(domToBlob).toHaveBeenCalledTimes(1)
    expect(ignored).toEqual([])
  })

  it('sends a preview only to a parent on the shell origin', async () => {
    const embedder = requestFromParent(
      { type: STATIC_FILES_APP_PREVIEW_REQUEST_MESSAGE },
      `${SHELL_ORIGIN}.embedder.test`
    )
    const answered = requestFromParent({ type: STATIC_FILES_APP_PREVIEW_REQUEST_MESSAGE })
    await vi.waitFor(() => expect(answered).toHaveLength(1))

    // Both requests take the same path, so had the embedder's been answered, domToBlob would already have run for it.
    expect(domToBlob).toHaveBeenCalledTimes(1)
    expect(embedder).toEqual([])
  })
})
