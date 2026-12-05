import type { Metadata } from 'next'
import { RadioStudioEditor } from './radio-studio-editor'
import '../studio/studio.css'

export const metadata: Metadata = {
  title: 'Radio Studio',
  robots: { index: false, follow: false },
}

export default function RadioStudioPage() {
  return <RadioStudioEditor />
}
