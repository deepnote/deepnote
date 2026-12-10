import { PassThrough } from 'node:stream'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { afterEach, describe, expect, it, vi } from 'vitest'

const { shutdownRuntime, registerRuntimeShutdownHooks } = vi.hoisted(() => ({
  shutdownRuntime: vi.fn(),
  registerRuntimeShutdownHooks: vi.fn(),
}))

vi.mock('./runtime', () => ({ shutdownRuntime, registerRuntimeShutdownHooks }))

import packageJson from '../package.json'
import { createServer, startServer } from './server'

afterEach(() => {
  vi.restoreAllMocks()
  vi.clearAllMocks()
})

describe('server version', () => {
  it('reports the @deepnote/mcp package version in the initialize response', async () => {
    const server = createServer()
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
    await server.connect(serverTransport)
    const client = new Client({ name: 'test-client', version: '0.0.0' }, { capabilities: {} })
    await client.connect(clientTransport)
    expect(client.getServerVersion()).toEqual({ name: 'deepnote', version: packageJson.version })
    await client.close()
    await server.close()
  })
})

describe('stdio shutdown', () => {
  it.each(['end', 'close'] as const)('waits for runtime cleanup on stdin %s before exiting', async event => {
    const stdin = new PassThrough()
    vi.spyOn(process, 'stdin', 'get').mockReturnValue(stdin as unknown as typeof process.stdin)
    const exit = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never)
    let finishShutdown!: () => void
    shutdownRuntime.mockReturnValue(
      new Promise<void>(resolve => {
        finishShutdown = resolve
      })
    )

    await startServer()
    expect(registerRuntimeShutdownHooks).toHaveBeenCalledOnce()
    stdin.emit(event)
    await Promise.resolve()
    expect(shutdownRuntime).toHaveBeenCalledOnce()
    expect(exit).not.toHaveBeenCalled()

    // EOF is commonly followed by close; cleanup must run only once.
    stdin.emit('end')
    stdin.emit('close')
    expect(shutdownRuntime).toHaveBeenCalledOnce()
    finishShutdown()
    await vi.waitFor(() => expect(exit).toHaveBeenCalledExactlyOnceWith(0))
    stdin.destroy()
  })
})
