import { agenda } from './agenda'
import { Heading, Incomplete, Nothing, NotReady, Page } from './parts'
import { Group, Rows } from './rows'
import { useApp } from './state'
import { useText } from './text'

export function ProjectsPage() {
  const t = useText()
  const { feed, now } = useApp()
  const items = feed?.items.filter((i) => i.section === 'projects') ?? []
  const stretches = agenda(items, now, t)
  const over = items.filter((i) => i.over)
  return (
    <Page title={t.projects}>
      <Heading>{t.projects}</Heading>
      {!feed && <NotReady />}
      {stretches.length === 0 && <Nothing section="projects" />}
      {stretches.map((s) => (
        <Group key={s.key} name={s.name}>
          <Rows items={s.items} />
        </Group>
      ))}
      <Incomplete section="projects" />
      {over.length > 0 && (
        <details className="mt-14">
          <summary className="link inline-block cursor-pointer text-soft">{t.past(over.length)}</summary>
          <div className="pt-4">
            <Rows items={over} />
          </div>
        </details>
      )}
    </Page>
  )
}
