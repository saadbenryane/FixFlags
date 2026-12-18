'use client'

import { useId, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'

type Prompt = { label: string; body: string; copy: string; copied: string; manual: string }

/** Only copies the visible request. This never sends it or logs a repair. */
export function AgentPrompt({ prompt: C }: { prompt: Prompt }) {
  const id = useId()
  const input = useRef<HTMLTextAreaElement>(null)
  const [message, setMessage] = useState('')

  async function copy() {
    try {
      await navigator.clipboard.writeText(C.body)
      setMessage(C.copied)
    } catch {
      setMessage(C.manual)
      input.current?.focus()
      input.current?.select()
    }
  }

  return <div className="space-y-3">
    <label htmlFor={id} className="block text-sm font-medium">{C.label}</label>
    <Textarea id={id} ref={input} readOnly value={C.body} rows={5}
      onFocus={event => event.currentTarget.select()} className="text-sm leading-relaxed" />
    <Button type="button" variant="outline" onClick={() => void copy()}>{C.copy}</Button>
    {message ? <p role="status" className="text-sm text-muted-foreground">{message}</p> : null}
  </div>
}
