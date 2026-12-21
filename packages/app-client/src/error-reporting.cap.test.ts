// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { STATIC_FILES_APP_MAX_ERRORS } from './protocol'

// Its own file: reaching the cap leaves no error budget for any later test in the same window.
it('reports no more than STATIC_FILES_APP_MAX_ERRORS distinct errors per page load', async () => {
  const script = document.createElement('script')
  script.src = 'https://deepnote.test/static/app-client/v1.js'
  Object.defineProperty(document, 'currentScript', { value: script, configurable: true })
  const postMessage = vi.fn()
  const shell = document.createElement('iframe')
  document.body.append(shell)
  if (shell.contentWindow == null) {
    throw new Error('iframe contentWindow is null')
  }
  vi.spyOn(shell.contentWindow, 'postMessage').mockImplementation(postMessage)
  vi.spyOn(window, 'parent', 'get').mockReturnValue(shell.contentWindow)
  const { reportErrorsToParent } = await import('./error-reporting')
  reportErrorsToParent()
  postMessage.mockClear()

  for (let count = 1; count <= STATIC_FILES_APP_MAX_ERRORS + 1; count++) {
    window.dispatchEvent(new ErrorEvent('error', { error: new Error(`failure ${count}`) }))
  }

  expect(postMessage).toHaveBeenCalledTimes(STATIC_FILES_APP_MAX_ERRORS)
})
