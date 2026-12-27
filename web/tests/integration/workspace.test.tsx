import { act, render, renderHook, screen, waitFor } from '@testing-library/react'
import { useWorkspace, WorkspaceProvider } from '@/lib/workspace'
import { layout } from '../support/fixtures'
import { Providers, show, workspace } from '../support/render'
import { offline, pending, server } from '../support/server'

test('shows the fallback until the saved layout arrives', () => {
  server.on('GET /layout', pending)
  render(
    <Providers>
      <WorkspaceProvider fallback="Opening">Ready</WorkspaceProvider>
    </Providers>,
  )
  expect(screen.getByText('Opening')).toBeVisible()
})

test('several quick changes apply at once and are saved together', async () => {
  await show(null)
  act(() => {
    workspace.open('SYN:GOLD')
    workspace.update({ timeframe: '1D' })
  })
  expect(workspace.layout).toMatchObject({ instrument_id: 'SYN:GOLD', timeframe: '1D' })
  expect(server.sent('PUT /layout')).toEqual([])
  await waitFor(() => expect(server.sent('PUT /layout')).toHaveLength(1))
  expect(server.sent('PUT /layout')[0]).toEqual({ ...layout, instrument_id: 'SYN:GOLD', timeframe: '1D' })
})

test('a layout that could not be saved is saved with the next change', async () => {
  await show(null)
  server.on('PUT /layout', offline)
  act(() => workspace.open('SYN:GOLD'))
  await waitFor(() => expect(server.sent('PUT /layout')).toHaveLength(1))
  act(() => workspace.update({ timeframe: '1D' }))
  await waitFor(() => expect(server.sent('PUT /layout')).toHaveLength(2))
  expect(server.sent('PUT /layout')[1]).toMatchObject({ instrument_id: 'SYN:GOLD', timeframe: '1D' })
})

test('every ticket request is new, even when it asks for the same thing', async () => {
  await show(null)
  act(() => workspace.requestTicket({ side: 'buy' }))
  const first = workspace.ticket
  act(() => workspace.requestTicket({ side: 'buy' }))
  expect(workspace.ticket).toEqual({ side: 'buy', key: first.key + 1 })
})

test('using the workspace outside its provider is a clear mistake', () => {
  expect(() => renderHook(() => useWorkspace())).toThrow('useWorkspace needs WorkspaceProvider')
  jest.mocked(console.error).mock.calls.length = 0
})
