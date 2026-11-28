import { Plus, Trash2 } from 'lucide-react';
import { useRef } from 'react';
import { Button, Input, Notice } from '@/components/ui';
import type { SkillGroup, Skills } from './api';
import { ChipsInput, Group } from './fields';

const skillCount = (groups: SkillGroup[]) => groups.reduce((n, g) => n + g.skills.length, 0);
const count = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

function Categories({
  title,
  groups,
  onChange,
  color,
}: {
  title: string;
  groups: SkillGroup[];
  onChange: (next: SkillGroup[]) => void;
  color: string;
}) {
  // Stable keys, so removing a category doesn't move half-typed text to another.
  const keys = useRef<number[]>([]);
  const nextKey = useRef(0);
  while (keys.current.length < groups.length) keys.current.push(nextKey.current++);

  const update = (index: number, patch: Partial<SkillGroup>) =>
    onChange(groups.map((g, i) => (i === index ? { ...g, ...patch } : g)));

  return (
    <div className="space-y-3">
      {groups.map((group, index) => {
        const name = group.name || `category ${index + 1}`;
        return (
          <div
            key={keys.current[index]}
            className="space-y-3 rounded-[14px] border border-[var(--wp-hairline)] bg-[var(--wp-canvas)]/50 p-3"
          >
            <div className="flex gap-2">
              <Input
                aria-label={`${title}: name of category ${index + 1}`}
                value={group.name}
                placeholder="Category name (optional)"
                onChange={(e) => update(index, { name: e.target.value })}
              />
              <Button
                size="md"
                variant="ghost"
                aria-label={`Remove ${name} from ${title}`}
                onClick={() => {
                  keys.current.splice(index, 1);
                  onChange(groups.filter((_, i) => i !== index));
                }}
              >
                <Trash2 className="h-4 w-4" />
              </Button>
            </div>
            <ChipsInput
              label={`${title}: skills in ${name}`}
              values={group.skills}
              onChange={(skills) => update(index, { skills })}
              placeholder="Add a skill"
              color={color}
            />
          </div>
        );
      })}
      <Button size="sm" onClick={() => onChange([...groups, { name: '', skills: [] }])}>
        <Plus className="h-3.5 w-3.5" />
        <span>Add category</span>
      </Button>
    </div>
  );
}

export function SkillsForm({
  value,
  onChange,
}: {
  value: Skills;
  onChange: (next: Skills) => void;
}) {
  const set = (patch: Partial<Skills>) => onChange({ ...value, ...patch });
  return (
    <div>
      <div className="px-4 pb-3">
        <Notice tone="warning">
          Resumes and cover letters may only claim skills under Strong production and Hands-on.
          Add only what is true. An empty category is not saved.
        </Notice>
      </div>
      <Group
        title="Strong production"
        color="var(--wp-good)"
        defaultOpen
        summary={count(skillCount(value.strong_production), 'skill')}
        hint="Used for real, in production. Can appear in your documents."
      >
        <Categories
          title="Strong production"
          groups={value.strong_production}
          onChange={(strong_production) => set({ strong_production })}
          color="var(--wp-good)"
        />
      </Group>
      <Group
        title="Hands-on"
        color="var(--hue-1)"
        summary={count(skillCount(value.working_hands_on), 'skill')}
        hint="Worked with directly. Can appear in your documents."
      >
        <Categories
          title="Hands-on"
          groups={value.working_hands_on}
          onChange={(working_hands_on) => set({ working_hands_on })}
          color="var(--hue-1)"
        />
      </Group>
      <Group
        title="Still learning"
        color="var(--wp-warn)"
        summary={count(value.active_learning_wip.length, 'topic')}
        hint="Used for scoring only, never claimed."
      >
        <ChipsInput
          label="Learning now"
          values={value.active_learning_wip}
          onChange={(active_learning_wip) => set({ active_learning_wip })}
          placeholder="Add a topic"
          color="var(--wp-warn)"
        />
      </Group>
      <Group
        title="Not my lane"
        color="var(--wp-bad)"
        summary={count(value.not_my_lane.length, 'area')}
        hint="Jobs built on these score lower. Never claimed."
      >
        <ChipsInput
          label="Areas to avoid"
          values={value.not_my_lane}
          onChange={(not_my_lane) => set({ not_my_lane })}
          placeholder="Add an area"
          color="var(--wp-bad)"
        />
      </Group>
    </div>
  );
}
