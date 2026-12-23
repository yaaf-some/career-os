/* Made-up content shared by the three designs. No real companies or people. */
window.D = {
  role: 'Platform Engineer',
  company: 'Saltmarsh Grid',
  place: 'Remote, Toronto hours',
  match: 'A strong match',
  covered: '2 of 3 asks covered by your facts',
  closes: 'Closes Friday, January 8',
  fit: [
    {
      fact: 'Ran a small Kubernetes cluster for a team of six, including upgrades and on-call for a year.',
      ask: 'run Kubernetes clusters',
    },
    {
      fact: 'Built the CI pipeline that took releases from once a fortnight to most days.',
      ask: 'own our CI and release pipelines',
    },
  ],
  gap: 'Terraform. You have written it for a home lab, never for a team, so call it that and no more.',
  gapFact: 'Wrote Terraform for a home lab with two environments.',
  gapAsk: 'write Terraform for production',
  angle: [
    'Open with the cluster you ran and the year you carried its pager. It answers their first ask in one breath, and it is the part of the posting they spend the most words on.',
    'Then the pipeline: say how often you released before and after. If Terraform comes up, say you have used it in your own lab and want to use it with a team.',
  ],
  posting: [
    'Saltmarsh Grid keeps the lights on for small coastal utilities. The platform team is four people. You would look after the clusters, the pipelines and the way changes reach customers.',
    'We care more about calm, careful work than about speed. On-call is one week in five and we fix what wakes us.',
  ],
  // [role, company, state, note]
  log: [
    ['Platform Engineer', 'Saltmarsh Grid', 'Kept', 'Closes Jan 8'],
    ['Site Reliability Engineer', 'Example Cloud', 'Sent', 'Follow up today'],
    ['DevOps Engineer', 'Fixture Labs', 'Interview', 'Jan 5, 2 pm'],
    ['Cloud Engineer', 'Demo Data Co', 'Kept', 'Letter drafted'],
    ['Infrastructure Engineer', 'Lantern Freight', 'Sent', 'Sent Dec 18'],
    ['Systems Administrator', 'Brinewell Health', 'Closed', 'No reply'],
    ['Junior Platform Engineer', 'Gullstone', 'Kept', 'Closes Jan 12'],
    ['Release Engineer', 'Northpier Media', 'Sent', 'Sent Dec 20'],
    ['Network Engineer', 'Cordage & Sons', 'Offer', 'Answer by Jan 9'],
    ['Support Engineer', 'Tidewater Schools', 'Closed', 'Filled'],
  ],
  places: [
    // name, left %, top %  (the Broken Coast)
    ['Last Watch', 70, 9],
    ['Bellwatch', 19, 22],
    ['Wheelhouse', 48, 43],
    ['Millhaven', 19, 58],
    ['Sunken Sun', 77, 59],
    ['Bell Marsh', 24, 83],
  ],
};

/* ?s=report|log|empty|chart|catch|hud|load  &t=2 doubles the text */
const q = new URLSearchParams(location.search);
window.S = q.get('s') || 'report';
if (q.get('t') === '2') document.documentElement.style.fontSize = '200%';
document.documentElement.dataset.screen = window.S;
window.esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

/* The risky button takes two taps: the first only uncovers the second. */
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-arm],[data-disarm]');
  if (!b) return;
  const box = b.closest('.danger');
  const on = b.hasAttribute('data-arm');
  box.classList.toggle('armed', on);
  box.querySelector(on ? '[data-disarm]' : '[data-arm]').focus();
});

/* The coast, drawn once; each design colours it by its classes. viewBox 100 x 130. */
window.COAST = `
<path class="land" d="M0 0H44C40 8 34 7 28 12C22 17 14 20 15 28C16 35 12 39 16 46C20 51 34 49 33 55C32 61 16 58 12 66C9 75 14 80 24 84C34 88 40 86 38 93C36 98 22 96 14 102C6 108 8 114 18 117C28 120 40 122 44 130H0Z"/>
<path class="land" d="M45 22c5-3 8 1 8 8s4 14 1 20s-9 4-10-3s-3-22 1-25Z"/>
<path class="land" d="M54 76c5-3 9 0 8 8s-1 16-5 20s-8 1-7-7s0-19 4-21Z"/>
<circle class="land" cx="70" cy="12" r="7"/><circle class="land" cx="77" cy="77" r="7"/><circle class="land" cx="48" cy="56" r="3.6"/>
<circle class="land" cx="66" cy="115" r="5"/><circle class="land" cx="86" cy="42" r="2.6"/><circle class="land" cx="75" cy="98" r="2"/>
<path class="route" d="M48 56L27 30L44 18L65 17L60 40L48 56L77 77M48 56L19 75L37 89L19 110L40 100L56 76L77 77"/>`;
