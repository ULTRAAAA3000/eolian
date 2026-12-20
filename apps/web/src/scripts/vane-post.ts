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
