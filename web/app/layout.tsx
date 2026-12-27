import type { Metadata } from 'next'
import type { ReactNode } from 'react'
import '@fontsource/ibm-plex-sans-condensed/latin-400.css'
import '@fontsource/ibm-plex-sans-condensed/latin-600.css'
import './globals.css'
import { Shell } from '@/components/shell'

export const metadata: Metadata = { title: 'Southerly', description: 'A personal trading terminal' }

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en-AU">
      <body>
        <Shell>{children}</Shell>
      </body>
    </html>
  )
}
