// The server only knows UTC: show times, and read the date field, in the person's own time zone.
const tz = document.getElementById('tz') as HTMLInputElement | null;
if (tz) tz.value = String(new Date().getTimezoneOffset());

const tzLabel = document.getElementById('tzname');
if (tzLabel) {
  try {
    tzLabel.textContent = `(${Intl.DateTimeFormat().resolvedOptions().timeZone})`;
  } catch {
    /* an old browser: the label is only a hint */
  }
}

const when = document.getElementById('when') as HTMLInputElement | null;

// Switching channel groups reloads the page: carry what was already written across.
const draftKey = 'vane-draft';
const form = when?.form;
const fields = form
  ? ['content', 'mediaUrl', 'when'].map(
      (name) => form.elements.namedItem(name) as HTMLInputElement | HTMLTextAreaElement,
    )
  : [];
try {
  const saved = JSON.parse(sessionStorage.getItem(draftKey) ?? 'null') as string[] | null;
  sessionStorage.removeItem(draftKey);
  if (saved) {
    fields.forEach((f, i) => {
      if (!f.value) f.value = saved[i] ?? '';
    });
  }
} catch {
  /* storage blocked: the draft is simply not carried over */
}
document.querySelectorAll('a[data-group-link]').forEach((a) => {
  a.addEventListener('click', () => {
    if (!fields[0]?.value && !fields[1]?.value) return;
    try {
      sessionStorage.setItem(draftKey, JSON.stringify(fields.map((f) => f.value)));
    } catch {
      /* as above */
    }
  });
});

if (when && !when.value) {
  const d = new Date(Date.now() + 3600 * 1000);
  d.setMinutes(0, 0, 0);
  const p = (n: number) => String(n).padStart(2, '0');
  when.value = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

document.querySelectorAll('time[data-local]').forEach((t) => {
  const d = new Date(t.getAttribute('datetime') ?? '');
  if (!Number.isNaN(d.getTime())) {
    t.textContent = d.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
  }
});
