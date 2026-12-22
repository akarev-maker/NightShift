const $ = (id) => document.getElementById(id)
const params = new URLSearchParams(location.hash.slice(1))
if (params.has('key')) {
  localStorage.nightshiftKey = params.get('key')
  localStorage.options = params.get('options') || '{}'
  history.replaceState(null, '', location.pathname)
}
const config = JSON.parse(localStorage.options || '{}')
const promptBox = document.querySelector('textarea')
let timer,
  version = 0,
  requestId
promptBox.oninput = () => (requestId = undefined)
const clock = (t) =>
  new Date(t).toLocaleString(undefined, {
    ...(new Date(t).toDateString() === new Date().toDateString() ? {} : { weekday: 'short' }),
    hour: 'numeric',
    minute: '2-digit',
  })
function describe({ status, online, busy, deadline, wake }) {
  if (online)
    return [
      'Server is on',
      busy
        ? 'It stays on while a task runs.'
        : deadline > Date.now()
          ? 'Sleeps at ' + clock(deadline) + '.'
          : '',
    ]
  if (status === 'deallocated')
    return [
      'Server is asleep',
      wake > Date.now() ? 'Wakes up for your next task, ' + clock(wake) + '.' : '',
    ]
  if (status === 'starting' || status === 'running')
    return ['Server is waking up', 'This takes a few minutes. You can close this page.']
  if (status === 'deallocating' || status === 'stopping')
    return ['Server is shutting down', 'You can start it again in a minute or two.']
  return ['Server is ' + (status || 'not responding'), '']
}
function showBudget(b) {
  $('hours').textContent =
    b.remaining <= 0
      ? 'Azure credits are used up'
      : b.left <= 0
        ? 'Monthly limit reached'
        : (b.left < 10 ? b.left.toFixed(1) : Math.floor(b.left)) + ' server hours left this month'
  $('spent').textContent = '$' + b.spent.toFixed(2) + ' of $' + b.target.toFixed(2) + ' spent'
  $('bar').style.width = Math.min(100, (100 * b.hours) / (b.hours + b.left || 1)) + '%'
  $('budget').className = b.left < 5 ? 'low' : ''
  $('budget').hidden = false
}
// What the server last reported, so results can be read while it sleeps.
function showRecent(list = []) {
  $('recent').hidden = !list.length
  $('tasks').replaceChildren(
    ...list.map(({ title, status, url }) => {
      const row = document.createElement('li'),
        name = document.createElement(url?.startsWith('https://github.com/') ? 'a' : 'span'),
        state = document.createElement('b')
      if (name.href !== undefined) name.href = url
      name.textContent = title
      state.textContent = status === 'Complete' ? 'Done' : status
      state.className = status
      row.append(name, state)
      return row
    }),
  )
}
async function call(action) {
  clearTimeout(timer)
  const n = ++version
  if (!localStorage.nightshiftKey) {
    $('state').textContent = 'Pair this browser'
    $('message').textContent = 'Open the dashboard in this browser and tap Phone launcher.'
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
      headers: {
        Authorization: 'Bearer ' + localStorage.nightshiftKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ action, ...(submit ? { prompt, id: requestId, options: config } : {}) }),
    })
    if (!r.ok)
      throw Error(
        r.status === 403
          ? 'This browser’s pairing expired. Open the dashboard and tap Phone launcher.'
          : 'Couldn’t reach Azure. Try again in a moment.',
      )
    const data = await r.json()
    if (version !== n) return
    if (data.error) throw Error(data.error)
    const { status, online, queued } = data
    const asleep = status === 'deallocated' || status === 'stopped'
    $('actions').hidden = false
    ;[$('state').textContent, $('detail').textContent] = describe(data)
    showBudget(data.budget)
    showRecent(data.recent)
    $('dashboard').hidden = !online
    $('wake').hidden = !asleep
    $('submit').textContent = asleep ? 'Wake and queue task' : 'Queue task'
    if (submit) {
      promptBox.value = ''
      requestId = undefined
    }
    $('message').textContent = queued
      ? queued +
        (queued === 1 ? ' task' : ' tasks') +
        ' saved. The server picks up new tasks once it’s awake.'
      : ''
    if (!asleep || queued) timer = setTimeout(() => call('status'), online && !queued ? 30000 : 15000)
  } catch (e) {
    if (version !== n) return
    $('message').textContent = e.message
    $('state').textContent = 'Check connection'
    $('detail').textContent = ''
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
