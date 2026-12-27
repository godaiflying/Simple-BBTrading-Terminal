import '@testing-library/jest-dom'
import { webcrypto } from 'node:crypto'
import { charts } from './charts'
import { navigation } from './navigation'
import { server } from './server'

// jsdom has no modal dialogs.
HTMLDialogElement.prototype.showModal = function showModal() {
  this.open = true
}
HTMLDialogElement.prototype.close = function close() {
  this.open = false
  this.dispatchEvent(new Event('close'))
}
Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true })

const logged: unknown[][] = []
beforeEach(() => {
  server.reset()
  charts.length = 0
  navigation.reset()
  globalThis.fetch = server.fetch as unknown as typeof fetch
  logged.length = 0
  // React reports mistakes such as missing keys here. They fail the test instead of scrolling past.
  jest.spyOn(console, 'error').mockImplementation((...args) => logged.push(args))
})
afterEach(() => {
  expect(server.unexpected).toEqual([])
  expect(logged).toEqual([])
  jest.restoreAllMocks()
})
