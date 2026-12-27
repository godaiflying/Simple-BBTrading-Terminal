import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { useWorkspace, WorkspaceProvider } from '@/lib/workspace'

export const newClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } })

export function Providers({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>
}
let client = newClient()

/** What the workspace holds now, for tests of components that change it. */
export let workspace: ReturnType<typeof useWorkspace>
function Watch() {
  workspace = useWorkspace()
  return null
}

/** Renders inside the real data layer and workspace, over the fake server. */
export async function show(ui: ReactNode) {
  client = newClient()
  const view = render(
    <Providers>
      <WorkspaceProvider fallback={<p>Opening</p>}>
        <Watch />
        {ui}
      </WorkspaceProvider>
    </Providers>,
  )
  await waitFor(() => expect(screen.queryByText('Opening')).not.toBeInTheDocument())
  return { user: userEvent.setup(), ...view }
}
