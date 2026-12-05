import { cookies } from 'next/headers'
import { notFound } from 'next/navigation'
import { radioOwnerCookie, verifyRadioOwner } from '../../lib/radio-owner'
import { RadioStudioEditor } from './radio-studio-editor'
import '../studio/studio.css'

export default async function RadioStudioPage() {
  if (!verifyRadioOwner((await cookies()).get(radioOwnerCookie)?.value)) notFound()
  return <RadioStudioEditor />
}
