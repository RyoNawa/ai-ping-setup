'use strict'
const byId = id => document.getElementById(id)
const copy = byId('copy')
copy.hidden = false
copy.addEventListener('click', async () => {
  const field = byId('request')
  try {
    await navigator.clipboard.writeText(field.textContent)
    byId('result').textContent = 'Copied. Paste the request into your AI chat.'
  } catch {
    byId('prompt').open = true
    const range = document.createRange()
    range.selectNodeContents(field)
    const selection = window.getSelection()
    selection.removeAllRanges()
    selection.addRange(range)
    byId('result').textContent = 'Copy the selected text and paste it into your AI chat.'
  }
})
const options = document.querySelectorAll('[data-view]')
options.forEach(button => button.addEventListener('click', () => {
  const timer = button.dataset.view === 'timer'
  options.forEach(item => item.setAttribute('aria-pressed',String(item === button)))
  byId('time').textContent = timer ? '00:05' : '14:30'
  byId('reason').textContent = timer ? 'Approve the draft' : 'Review the quote'
  byId('caption').textContent = timer ? 'Example · A decision is waiting' : 'Example · A time you chose'
  byId('arc').setAttribute('stroke-dasharray',timer ? '68 100' : '40 100')
  byId('dot').setAttribute('transform',timer ? 'rotate(244.8 160 160)' : 'rotate(144 160 160)')
}))
