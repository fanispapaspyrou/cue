import { Link } from 'react-router'
import { useApp } from './state'
import type { Item, Section } from './feed'
import { Context, Incomplete, Nothing, NotReady, Page, Row, When } from './parts'
import { useText } from './text'

export function SectionPage({ section }: { section: Section }) {
  const t = useText()
  const { feed } = useApp()
  const items = feed?.items.filter((i) => i.section === section) ?? []
  const ahead = items.filter((i) => !i.over)
  const over = items.filter((i) => i.over)
  return (
    <Page title={t[section]}>
      <h1 className="sr-only">{t[section]}</h1>
      {!feed && <NotReady />}
      {ahead.length === 0 && <Nothing section={section} />}
      <ul className="space-y-10 sm:space-y-12">
        {ahead.map((item, i) => (
          <ListItem key={item.id} item={item} big={i === 0} />
        ))}
      </ul>
      <Incomplete section={section} />
      {over.length > 0 && (
        <details className="mt-16">
          <summary className="link inline-block cursor-pointer text-soft">{t.past(over.length)}</summary>
          <ul className="mt-8 space-y-8">
            {over.map((item) => (
              <ListItem key={item.id} item={item} big={false} />
            ))}
          </ul>
        </details>
      )}
    </Page>
  )
}

function ListItem({ item, big }: { item: Item; big: boolean }) {
  const { isNew } = useApp()
  return (
    <li className="band relative">
      <Row left={<When item={item} big={big} />}>
        <h2 className={big ? 'display font-semibold' : 'text-xl font-semibold'}>
          <Link to={`/${item.section}/${item.id}`} viewTransition className="cover">
            {item.title}
          </Link>
        </h2>
        <Context item={item} fresh={isNew(item)} />
      </Row>
    </li>
  )
}
