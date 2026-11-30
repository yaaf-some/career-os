import type { ScannerDefaults, ScoringWeights, Targeting } from './api';
import { ChipsInput, Group, NumberField, TextField, ToggleField } from './fields';
import { weightTotal, WeightsEditor } from './weights';

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function TargetingForm({
  value,
  onChange,
  defaults,
  defaultWeights,
}: {
  value: Targeting;
  onChange: (next: Targeting) => void;
  defaults: ScannerDefaults;
  defaultWeights: ScoringWeights;
}) {
  const { candidate, roles, compensation, location_policy: location, scanner_filters: filters } =
    value;
  const set = (patch: Partial<Targeting>) => onChange({ ...value, ...patch });
  const setCandidate = (patch: Partial<Targeting['candidate']>) =>
    set({ candidate: { ...candidate, ...patch } });
  const setRoles = (patch: Partial<Targeting['roles']>) => set({ roles: { ...roles, ...patch } });
  const setBand = (patch: Partial<Targeting['roles']['level_band']>) =>
    setRoles({ level_band: { ...roles.level_band, ...patch } });
  const setPay = (patch: Partial<Targeting['compensation']>) =>
    set({ compensation: { ...compensation, ...patch } });
  const setLocation = (patch: Partial<Targeting['location_policy']>) =>
    set({ location_policy: { ...location, ...patch } });
  const setFilters = (patch: Partial<Targeting['scanner_filters']>) =>
    set({ scanner_filters: { ...filters, ...patch } });

  const remoteUs = location.remote_us ?? defaults.remoteUs;
  const levelMax = roles.level_band.max_yoe;
  const w = value.scoring_weights;

  return (
    <div>
      <Group
        title="Roles and level"
        color="var(--hue-1)"
        defaultOpen
        summary={roles.primary.join(', ') || 'No roles yet'}
      >
        <ChipsInput
          label="Main role titles"
          values={roles.primary}
          onChange={(primary) => setRoles({ primary })}
          emptyNote="Scoring has no main role to compare against."
          color="var(--hue-1)"
        />
        <ChipsInput
          label="Also open to"
          values={roles.secondary}
          onChange={(secondary) => setRoles({ secondary })}
          color="var(--hue-2)"
        />
        <TextField
          label="Level name"
          value={roles.level_band.label}
          onChange={(label) => setBand({ label })}
          placeholder="Junior to mid"
        />
        <div className="grid grid-cols-3 gap-2">
          <NumberField
            label="Level from (years)"
            value={roles.level_band.min_yoe}
            onChange={(min_yoe) => setBand({ min_yoe })}
            placeholder="0"
          />
          <NumberField
            label="Level up to (years)"
            value={levelMax}
            onChange={(max_yoe) => setBand({ max_yoe })}
            placeholder="4"
          />
          <NumberField
            label="Your experience (years)"
            value={candidate.years_of_experience}
            onChange={(years_of_experience) => setCandidate({ years_of_experience })}
            decimal
          />
        </div>
      </Group>

      <Group
        title="Locations"
        color="var(--hue-3)"
        summary={`${remoteUs ? 'Remote US or ' : ''}${
          location.metro_hybrid_or_onsite.join(', ') || defaults.metroAreas.join(', ')
        }`}
      >
        <ToggleField
          label="Remote roles in the US"
          checked={remoteUs}
          onChange={(remote_us) => setLocation({ remote_us })}
          hint={
            remoteUs
              ? 'Scans keep US-remote roles.'
              : 'Scans keep only roles in your metro areas.'
          }
        />
        <ChipsInput
          label="Metro areas for hybrid or on-site"
          values={location.metro_hybrid_or_onsite}
          onChange={(metro_hybrid_or_onsite) => setLocation({ metro_hybrid_or_onsite })}
          placeholder="A city or region"
          hint="Matched against each job's location. “Los Angeles”, “Orange County” and “SoCal” include their nearby cities; any other name matches only those words, so add each city you would accept."
          emptyNote="The scanner uses these areas and their nearby cities."
          defaults={defaults.metroAreas}
          replacesDefaults
          color="var(--hue-3)"
        />
        <TextField
          label="Home location"
          value={candidate.home_location}
          onChange={(home_location) => setCandidate({ home_location })}
          placeholder="City, State"
        />
        <ChipsInput
          label="Countries you can work in"
          values={candidate.authorized_in}
          onChange={(authorized_in) => setCandidate({ authorized_in })}
          hint="Used by AI scoring and your documents. The scanner's location filter is built around US-remote roles."
          color="var(--hue-4)"
        />
        <ToggleField
          label="Needs visa sponsorship"
          checked={candidate.needs_sponsorship ?? false}
          onChange={(needs_sponsorship) => setCandidate({ needs_sponsorship })}
        />
      </Group>

      <Group
        title="Pay"
        color="var(--hue-4)"
        summary={compensation.target_range ?? 'No target set'}
        hint="AI scoring weighs this. The scanner does not filter on pay."
      >
        <div className="grid grid-cols-[5rem_1fr] gap-2">
          <TextField
            label="Currency"
            value={compensation.currency}
            onChange={(currency) => setPay({ currency })}
            placeholder="USD"
          />
          <TextField
            label="Target range"
            value={compensation.target_range}
            onChange={(target_range) => setPay({ target_range })}
            placeholder="90,000 to 120,000"
          />
        </div>
        <NumberField
          label="Lowest you would take (per year)"
          value={compensation.minimum}
          onChange={(minimum) => setPay({ minimum })}
          placeholder="No minimum"
        />
      </Group>

      <Group
        title="Dealbreakers and boosts"
        color="var(--hue-7)"
        summary={`${count(value.hard_dealbreakers.length, 'dealbreaker')}, ${count(value.positive_boosts.length, 'boost')}`}
      >
        <ChipsInput
          label="Dealbreakers"
          values={value.hard_dealbreakers}
          onChange={(hard_dealbreakers) => set({ hard_dealbreakers })}
          hint="A match caps the score at 35 and suggests skipping."
          placeholder="Add a dealbreaker"
          color="var(--status-bad)"
        />
        <ChipsInput
          label="Boosts"
          values={value.positive_boosts}
          onChange={(positive_boosts) => set({ positive_boosts })}
          hint="Signs of a good fit."
          placeholder="Add a boost"
          color="var(--status-good)"
        />
      </Group>

      <Group
        title="Score weights"
        color="var(--hue-5)"
        summary={`${w.role_stack} / ${w.level_reachability} / ${w.vibe_culture} / ${w.logistics_comp}${
          weightTotal(w) === 100 ? '' : ` (total ${weightTotal(w)}, must be 100)`
        }`}
        hint="How much each part counts in a job's 0 to 100 score."
      >
        <WeightsEditor
          weights={w}
          defaults={defaultWeights}
          onChange={(scoring_weights) => set({ scoring_weights })}
        />
      </Group>

      <Group
        title="Search filters"
        color="var(--hue-6)"
        summary="What a scan keeps"
        hint="These decide what future scans keep. Jobs already here are not removed. Keywords match whole words in the job title."
      >
        <ChipsInput
          label="Target title keywords"
          values={filters.target_title_keywords}
          onChange={(target_title_keywords) => setFilters({ target_title_keywords })}
          emptyNote="A title must match one of these built-in keywords."
          defaults={defaults.targetTitleKeywords}
          replacesDefaults
          color="var(--hue-6)"
        />
        <ChipsInput
          label="Excluded seniority"
          values={filters.excluded_seniority}
          onChange={(excluded_seniority) => setFilters({ excluded_seniority })}
          emptyNote="Titles at these levels are dropped."
          defaults={defaults.excludedSeniority}
          replacesDefaults
          color="var(--status-warn)"
        />
        <ChipsInput
          label="Excluded fields"
          values={filters.excluded_domains}
          onChange={(excluded_domains) => setFilters({ excluded_domains })}
          emptyNote="Titles in these fields are dropped, by the usual words for each."
          defaults={defaults.excludedDomains}
          replacesDefaults
          color="var(--status-bad)"
        />
        <div className="grid grid-cols-2 gap-2">
          <NumberField
            label="Most years a posting may require"
            value={filters.max_yoe}
            onChange={(max_yoe) => setFilters({ max_yoe })}
            placeholder={String(levelMax ?? defaults.maxYoe)}
            hint={
              filters.max_yoe !== null
                ? undefined
                : levelMax !== null
                  ? `Empty: uses “Level up to” (${levelMax}).`
                  : `Empty: ${defaults.maxYoe}.`
            }
          />
          <NumberField
            label="Oldest posting (days)"
            value={filters.max_posting_age_days}
            onChange={(max_posting_age_days) => setFilters({ max_posting_age_days })}
            placeholder={String(defaults.maxPostingAgeDays)}
            hint={
              filters.max_posting_age_days === null
                ? `Empty: ${defaults.maxPostingAgeDays} days.`
                : undefined
            }
          />
        </div>
        <ToggleField
          label="Strict location"
          checked={filters.strict_location ?? defaults.strictLocation}
          onChange={(strict_location) => setFilters({ strict_location })}
          hint="Drop postings that don't say where they are."
        />
      </Group>
    </div>
  );
}
