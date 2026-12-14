// @vitest-environment jsdom
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { STATIC_FILES_APP_PREVIEW_REQUEST_MESSAGE } from './protocol'

const SHELL_ORIGIN = 'https://deepnote.test'
const mockPreview = new Blob(['png'], { type: 'image/png' })

vi.mock('modern-screenshot', () => ({ domToBlob: vi.fn(async () => mockPreview) }))

describe('answerPreviewRequests', () => {
  let parent: Window

  beforeAll(async () => {
    const script = document.createElement('script')
    script.src = `${SHELL_ORIGIN}/static/app-client/v1.js`
    Object.defineProperty(document, 'currentScript', { value: script, configurable: true })
    // jsdom has no FontFaceSet.
    Object.defineProperty(document, 'fonts', { configurable: true, value: { ready: Promise.resolve() } })
    const frame = document.createElement('iframe')
    document.body.append(frame)
    if (frame.contentWindow == null) {
      throw new Error('iframe contentWindow is null')
    }
    parent = frame.contentWindow
    vi.spyOn(window, 'parent', 'get').mockReturnValue(parent)
    const { answerPreviewRequests } = await import('./preview-capture')
    answerPreviewRequests()
  })

  function requestPreview(origin: string) {
    const port = {
      onmessage: null,
      onmessageerror: null,
      // A mock has one call signature, so it takes the arguments of both postMessage overloads.
      postMessage: vi.fn<(message: unknown, transferOrOptions?: Transferable[] | StructuredSerializeOptions) => void>(),
      close: vi.fn<MessagePort['close']>(),
      start: vi.fn<MessagePort['start']>(),
      addEventListener: vi.fn<MessagePort['addEventListener']>(),
      removeEventListener: vi.fn<MessagePort['removeEventListener']>(),
      dispatchEvent: vi.fn<MessagePort['dispatchEvent']>(),
    } satisfies MessagePort
    window.dispatchEvent(
      new MessageEvent('message', {
        data: { type: STATIC_FILES_APP_PREVIEW_REQUEST_MESSAGE },
        origin,
        source: parent,
        ports: [port],
      })
    )
    return port
  }

  it('sends a preview only to a parent on the shell origin', async () => {
    const embedder = requestPreview(`${SHELL_ORIGIN}.embedder.test`)
    const shell = requestPreview(SHELL_ORIGIN)

    // Both requests take the same path, so a reply to the embedder would arrive before the shell's.
    await vi.waitFor(() => expect(shell.postMessage).toHaveBeenCalledWith(mockPreview))
    expect(embedder.postMessage).not.toHaveBeenCalled()
  })
})
