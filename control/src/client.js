const $ = (id) => document.getElementById(id)
const params = new URLSearchParams(location.hash.slice(1))
if (params.has('key')) {
  localStorage.nightshiftKey = params.get('key')
  localStorage.options = params.get('options') || '{}'
  history.replaceState(null, '', location.pathname)
}
const config = JSON.parse(localStorage.options || '{}')
const promptBox = document.querySelector('textarea')
$('options').textContent =
  'Uses paired settings · ' +
  (config.team || []).map((a) => config.models[a] + ' / ' + (config.effort?.[a] || 'Auto')).join(' · ')
let timer,
  version = 0,
  requestId
promptBox.oninput = () => (requestId = undefined)
async function call(action) {
  clearTimeout(timer)
  const n = ++version
  if (!localStorage.nightshiftKey) {
    $('state').textContent = 'Pair this browser'
    $('message').textContent = 'Open Phone launcher on your private dashboard first.'
    return
  }
  const prompt = promptBox.value.trim()
  if (action === 'submit' && !prompt) {
    $('message').textContent = 'Write a task first.'
    return
  }
  const submit = action === 'submit'
  if (submit) requestId ??= crypto.randomUUID()
  if (action !== 'status') $('message').textContent = 'Contacting Azure…'
  $('submit').disabled = $('wake').disabled = true
  try {
    const r = await fetch('/power', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + localStorage.nightshiftKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, ...(submit ? { prompt, id: requestId, options: config } : {}) }),
    })
    if (!r.ok)
      throw Error(
        r.status === 403
          ? 'Pair again from the private dashboard.'
          : 'Could not contact Azure. Retry shortly.',
      )
    const data = await r.json()
    if (version !== n) return
    if (data.error) throw Error(data.error)
    const { status, budget, online, queued } = data
    $('actions').hidden = false
    $('state').textContent = online
      ? 'Worker online'
      : status === 'deallocated'
        ? 'Sleeping'
        : status === 'running'
          ? 'Connecting to worker…'
          : status
    $('budget').textContent =
      '$' +
      budget.spent.toFixed(2) +
      ' of $7.50 this month · ~$' +
      budget.remaining.toFixed(2) +
      ' credits left · ' +
      budget.left.toFixed(1) +
      ' compute hours left this month (estimated)'
    $('dashboard').hidden = !online
    $('wake').hidden = online || status === 'starting'
    $('submit').textContent = online ? 'Queue task' : 'Wake & queue task'
    if (submit) {
      promptBox.value = ''
      requestId = undefined
    }
    if (queued) $('message').textContent = queued + ' saved for delivery. You can close this page.'
    else if (online) $('message').textContent = 'Open the dashboard to check the queue or shut down.'
    else
      $('message').textContent =
        status === 'deallocated' ? 'Compute is off.' : 'Allow a few minutes to start.'
    if (queued || (!online && status !== 'deallocated')) timer = setTimeout(() => call('status'), 15000)
  } catch (e) {
    $('message').textContent = e.message
    $('state').textContent = 'Check connection'
  } finally {
    if (n === version) $('submit').disabled = $('wake').disabled = false
  }
}
$('submit').onclick = () => call('submit')
$('wake').onclick = () => call('wake')
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) call('status')
})
call('status')
