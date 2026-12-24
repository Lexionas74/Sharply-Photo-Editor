type InlineInputProps = {
  label: string
  onSubmit: (text: string) => void
  onClose: () => void
}

// A text box that appears in place of the button that opened it. Enter submits,
// Escape cancels, and clicking away keeps whatever was typed.
export function InlineInput({ label, onSubmit, onClose }: InlineInputProps) {
  const submit = (input: HTMLInputElement) => {
    const text = input.value.trim()
    // Cleared first: closing the box blurs it, which would submit a second time.
    input.value = ''
    if (text) onSubmit(text)
  }

  return (
    <input
      className="inline-input"
      autoFocus
      maxLength={60}
      placeholder={label}
      aria-label={label}
      onBlur={(event) => { submit(event.currentTarget); onClose() }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') submit(event.currentTarget)
        if (event.key === 'Escape') { event.currentTarget.value = ''; onClose() }
      }}
    />
  )
}
