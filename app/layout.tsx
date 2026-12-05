import type { Metadata } from 'next'
import { stationName } from '../lib/content'
import './globals.css'

export const metadata: Metadata = {
  title: { default: `${stationName} — Independent Radio`, template: `%s — ${stationName}` },
  description: 'Independent radio, music journalism and a magazine you can listen to.',
}

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body>{children}</body></html>
}
