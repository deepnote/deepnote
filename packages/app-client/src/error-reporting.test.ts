// @vitest-environment jsdom
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  STATIC_FILES_APP_ERROR_MESSAGE,
  STATIC_FILES_APP_MAX_ERROR_LENGTH,
  STATIC_FILES_APP_READY_MESSAGE,
} from './protocol'

const SHELL_ORIGIN = 'https://deepnote.test'

// The tests share one page, so every distinct error they report uses up one of its STATIC_FILES_APP_MAX_ERRORS.
// The cap itself is tested in error-reporting.cap.test.ts.
describe('reportErrorsToParent', () => {
  const postMessage = vi.fn()
  // biome-ignore lint/suspicious/noConsole: the suite and the module both replace console.error; this restores it
  const consoleError = console.error
  const writtenToConsole = vi.fn()
  let startupMessages: unknown[][] = []

  beforeAll(async () => {
    const script = document.createElement('script')
    script.src = `${SHELL_ORIGIN}/static/app-client/v1.js`
    Object.defineProperty(document, 'currentScript', { value: script, configurable: true })
    const shell = document.createElement('iframe')
    document.body.append(shell)
    if (shell.contentWindow == null) {
      throw new Error('iframe contentWindow is null')
    }
    vi.spyOn(shell.contentWindow, 'postMessage').mockImplementation(postMessage)
    vi.spyOn(window, 'parent', 'get').mockReturnValue(shell.contentWindow)
    console.error = writtenToConsole
    const { reportErrorsToParent } = await import('./error-reporting')
    reportErrorsToParent()
    startupMessages = postMessage.mock.calls.slice()
  })

  beforeEach(() => {
    postMessage.mockClear()
  })

  afterAll(() => {
    console.error = consoleError
    vi.restoreAllMocks()
  })

  const reported = () => postMessage.mock.calls.map(([message, origin]) => ({ message, origin }))

  it('tells the shell the page is ready when it starts', () => {
    expect(startupMessages).toEqual([[{ type: STATIC_FILES_APP_READY_MESSAGE, ready: true }, SHELL_ORIGIN]])
  })

  it('posts nothing when the page did not load the client from a script URL', async () => {
    Object.defineProperty(document, 'currentScript', { value: document.createElement('script'), configurable: true })
    vi.resetModules()
    const { postToParent } = await import('./error-reporting')

    postToParent({ type: STATIC_FILES_APP_READY_MESSAGE, ready: true })

    expect(postMessage).not.toHaveBeenCalled()
  })

  it('tells the shell the page is not ready while hidden, and ready again after a back-forward cache restore', () => {
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: false }))
    window.dispatchEvent(new PageTransitionEvent('pagehide'))
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))

    expect(reported()).toEqual([
      { message: { type: STATIC_FILES_APP_READY_MESSAGE, ready: false }, origin: SHELL_ORIGIN },
      { message: { type: STATIC_FILES_APP_READY_MESSAGE, ready: true }, origin: SHELL_ORIGIN },
    ])
  })

  it('reports a script error once, with its line and a source stripped of the access token', () => {
    const error = new ErrorEvent('error', {
      error: new TypeError('x is undefined'),
      lineno: 12,
      filename: 'https://app.deepnote.test/main.js?token=secret#top',
    })
    window.dispatchEvent(error)
    window.dispatchEvent(error)

    expect(reported()).toEqual([
      {
        message: {
          type: STATIC_FILES_APP_ERROR_MESSAGE,
          message: 'TypeError: x is undefined',
          line: 12,
          source: 'https://app.deepnote.test/main.js',
        },
        origin: SHELL_ORIGIN,
      },
    ])
  })

  it('reports an error that carries only a message, as a cross-origin script error does', () => {
    window.dispatchEvent(new ErrorEvent('error', { message: 'Script error.' }))

    expect(reported()).toEqual([
      {
        message: { type: STATIC_FILES_APP_ERROR_MESSAGE, message: 'Script error.', line: null, source: null },
        origin: SHELL_ORIGIN,
      },
    ])
  })

  it('cuts a reported message to STATIC_FILES_APP_MAX_ERROR_LENGTH characters', () => {
    // biome-ignore lint/suspicious/noConsole: a page's console errors are what the module reports
    console.error(`${'a'.repeat(STATIC_FILES_APP_MAX_ERROR_LENGTH)}b`)

    expect(reported()).toEqual([
      {
        message: {
          type: STATIC_FILES_APP_ERROR_MESSAGE,
          message: 'a'.repeat(STATIC_FILES_APP_MAX_ERROR_LENGTH),
          line: null,
          source: null,
        },
        origin: SHELL_ORIGIN,
      },
    ])
  })

  it('reports a script that fails to load, without its query', () => {
    const script = document.createElement('script')
    script.src = 'https://cdn.test/chart.js?token=secret'
    document.body.append(script)
    script.dispatchEvent(new Event('error'))
    script.remove()

    expect(reported()).toEqual([
      {
        message: {
          type: STATIC_FILES_APP_ERROR_MESSAGE,
          message: 'Failed to load https://cdn.test/chart.js',
          line: null,
          source: null,
        },
        origin: SHELL_ORIGIN,
      },
    ])
  })

  it('reports a stylesheet that fails to load', () => {
    const link = document.createElement('link')
    link.rel = 'stylesheet'
    link.href = 'https://cdn.test/theme.css'
    document.head.append(link)
    link.dispatchEvent(new Event('error'))
    link.remove()

    expect(reported()).toEqual([
      {
        message: {
          type: STATIC_FILES_APP_ERROR_MESSAGE,
          message: 'Failed to load https://cdn.test/theme.css',
          line: null,
          source: null,
        },
        origin: SHELL_ORIGIN,
      },
    ])
  })

  it('reports console errors and still writes them to the console', () => {
    const circular: Record<string, unknown> = {}
    circular.self = circular
    // biome-ignore lint/suspicious/noConsole: a page's console errors are what the module reports
    console.error('Chart failed:', { rows: 0 }, undefined, circular)

    expect(reported()).toEqual([
      {
        message: {
          type: STATIC_FILES_APP_ERROR_MESSAGE,
          message: 'Chart failed: {"rows":0} undefined [Unserializable value]',
          line: null,
          source: null,
        },
        origin: SHELL_ORIGIN,
      },
    ])
    expect(writtenToConsole).toHaveBeenCalledWith('Chart failed:', { rows: 0 }, undefined, circular)
  })

  it('reports an unhandled promise rejection with its reason', () => {
    window.dispatchEvent(
      new PromiseRejectionEvent('unhandledrejection', { promise: Promise.resolve(), reason: 'timeout' })
    )

    expect(reported()).toEqual([
      {
        message: {
          type: STATIC_FILES_APP_ERROR_MESSAGE,
          message: 'Unhandled promise rejection: timeout',
          line: null,
          source: null,
        },
        origin: SHELL_ORIGIN,
      },
    ])
  })
})
