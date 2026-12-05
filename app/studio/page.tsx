import Link from 'next/link';
import { notFound } from 'next/navigation';
import { listStudioUsers, readStudioContent, withStudioDatabase, type StudioRole, type StudioUser } from '../../lib/database';
import type { Article, Content, Show, Track } from '../../lib/content';
import { readRadioQueue } from '../../lib/radio-queue-files';
import {
  deleteArticle, deleteShow, deleteTrack, deleteUser, login, logout,
  saveArticle, saveSchedule, saveShow, saveTrack, saveUser, scheduleRadioDay,
} from './actions';
import { getStudioUser, mayAccessStudio, studioConfig } from './session';
import { BlocksEditor, ScheduleEditor } from './studio-editors';
import { ThemeSwitch } from '../../components/theme-switch';
import { versionOf } from './validate';
import './studio.css';

export const dynamic = 'force-dynamic';

const roles: Record<StudioRole, string> = {
  admin: 'Administration',
  editor: 'Editorial',
  journalist: 'Journalism',
  scheduler: 'Scheduling',
};

const navigation = [
  { id: 'radio', label: 'Radio', roles: ['admin', 'scheduler'] },
  { id: 'press', label: 'Press', roles: ['admin', 'editor', 'journalist'] },
  { id: 'magazine', label: 'Magazine', roles: ['admin', 'editor', 'journalist'] },
  { id: 'library', label: 'Library', roles: ['admin', 'scheduler'] },
  { id: 'users', label: 'Accounts', roles: ['admin'] },
] as const;

function Feedback({ saved, error }: { saved?: string; error?: string }) {
  if (error) return <p className="studio-feedback studio-error" role="alert">{error}</p>;
  if (saved) return <p className="studio-feedback" role="status">Saved.</p>;
  return null;
}

function Login({ error }: { error?: string }) {
  const configured = studioConfig();
  return <section className="studio-login">
    <h1>Studio</h1>
    <Feedback error={error} />
    {configured ? <form action={login} className="studio-form">
      <label>Username<input name="username" required maxLength={100} autoComplete="username" /></label>
      <label>Password<input name="password" type="password" required maxLength={200} autoComplete="current-password" /></label>
      <button className="studio-primary">Sign in</button>
    </form> : <p>Set up the initial account with the STUDIO_ADMIN_USER, STUDIO_ADMIN_PASSWORD and STUDIO_SESSION_SECRET environment variables.</p>}
  </section>;
}

function ShowForm({ show }: { show?: Show }) {
  return <details className="studio-item" open={!show}>
    <summary>{show ? show.title + ' · ' + show.host : 'New show'}</summary>
    <form action={saveShow} className="studio-form">
      <input name="id" type="hidden" value={show?.id ?? ''} />
      <div className="studio-fields">
        <label>Title<input name="title" defaultValue={show?.title} required maxLength={200} /></label>
        <label>Host or resident<input name="host" defaultValue={show?.host} required maxLength={200} /></label>
      </div>
      <label>Description<textarea name="description" rows={3} defaultValue={show?.description} required maxLength={2000} /></label>
      <div className="studio-inline">
        <button className="studio-primary">{show ? 'Save' : 'Create show'}</button>
        {show && <button className="studio-danger studio-secondary" formAction={deleteShow} formNoValidate>Delete</button>}
      </div>
    </form>
  </details>;
}

function RadioStudio({ content }: { content: Content }) {
  const { anchor, slots, tracks, shows } = content;
  const version = versionOf({ anchor, slots });
  const { loaded, issues } = readRadioQueue(content);
  const formatDate = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Paris', dateStyle: 'medium', timeStyle: 'short' });
  return <>
    <section className="studio-panel">
      <h2>Broadcast schedule</h2>
      <form className="studio-form" action={saveSchedule}>
        <input type="hidden" name="version" value={version} />
        <ScheduleEditor key={version} slots={slots} tracks={tracks} shows={shows} anchor={anchor} />
        <button className="studio-primary">Save schedule</button>
      </form>
    </section>
    <section className="studio-panel">
      <h2>JSON broadcast queue</h2>
      <form className="studio-form" action={scheduleRadioDay}>
        <input type="hidden" name="version" value={version} />
        <p>Choose when to broadcast a copy of the saved schedule.</p>
        <label>Broadcast start (UTC)<input name="startsAt" type="datetime-local" required /></label>
        <button className="studio-primary">Schedule as JSON</button>
      </form>
      {loaded.length > 0 && <ul className="studio-list">{loaded.map(day => <li key={day.file}>
        <span>{formatDate.format(day.startsAt)} · {day.count} {day.count === 1 ? 'slot' : 'slots'}</span><code>{day.file}</code>
      </li>)}</ul>}
      {issues.length > 0 && <ul className="studio-list">{issues.map(issue => <li key={issue.file}>
        <strong>{issue.file}</strong><span>{issue.error}</span>
      </li>)}</ul>}
    </section>
    <section className="studio-panel">
      <h2>Shows</h2>
      <ShowForm />
      {shows.map(show => <ShowForm show={show} key={show.id} />)}
    </section>
  </>;
}

function TrackForm({ track }: { track?: Track }) {
  return <details className="studio-item" open={!track}>
    <summary>{track ? track.title + ' · ' + track.artist : 'New track'}</summary>
    <form className="studio-form" action={saveTrack}>
      <input name="id" type="hidden" value={track?.id ?? ''} />
      <div className="studio-fields">
        <label>Title<input name="title" defaultValue={track?.title} required maxLength={200} /></label>
        <label>Artist<input name="artist" defaultValue={track?.artist} required maxLength={200} /></label>
        <label>Album<input name="album" defaultValue={track?.album} required maxLength={200} /></label>
        <label>Label<input name="label" defaultValue={track?.label} maxLength={200} /></label>
        <label>Genre<input name="genre" defaultValue={track?.genre} maxLength={200} /></label>
        <label>Duration in seconds<input name="duration" type="number" defaultValue={track?.duration} min={1} max={86400} step={1} required /></label>
        <label>Cover art<input name="art" defaultValue={track?.art} required maxLength={2000} /></label>
        <label>Spotify URI<input name="spotifyUri" defaultValue={track?.spotifyUri} maxLength={200} /></label>
      </div>
      <div className="studio-inline">
        <button className="studio-primary">{track ? 'Save' : 'Add to library'}</button>
        {track && <button className="studio-danger studio-secondary" formAction={deleteTrack} formNoValidate>Delete</button>}
      </div>
    </form>
  </details>;
}

function ArticleForm({ article, tracks, section, user }: {
  article?: Article; tracks: Track[]; section: Article['section']; user: StudioUser;
}) {
  const version = versionOf(article);
  return <section className="studio-panel">
    <h2>{article ? 'Edit article' : 'New article'}</h2>
    <form className="studio-form" action={saveArticle}>
      <input name="currentSlug" type="hidden" value={article?.slug ?? ''} />
      <input name="section" type="hidden" value={section} />
      <input name="version" type="hidden" value={version} />
      <div className="studio-fields">
        {!article && <label>URL slug
          <input name="slug" required maxLength={90} pattern="[a-z0-9][a-z0-9\-]{0,89}" placeholder="article-title" />
        </label>}
        <label>Title<input name="title" defaultValue={article?.title} required maxLength={200} /></label>
        <label>Category<input name="category" defaultValue={article?.category} required maxLength={200} /></label>
        <label>Author<input name="author" defaultValue={article?.author ?? user.username} required maxLength={200} readOnly={user.role === 'journalist'} /></label>
        <label>Article date<input name="date" type="date" defaultValue={article?.date.slice(0, 10) ?? new Date().toISOString().slice(0, 10)} required /></label>
        <label>Cover image<input name="art" defaultValue={article?.art} required maxLength={2000} /></label>
        <label>Tags (comma-separated)<input name="tags" defaultValue={article?.tags.join(', ')} maxLength={1000} /></label>
        {user.role !== 'journalist' && <>
          <label>Status<select name="status" defaultValue={article ? (article.status ?? 'published') : 'draft'}>
            <option value="draft">Draft</option><option value="published">Published</option>
          </select></label>
          <label>Scheduled publication (UTC)<input name="publishAt" type="datetime-local" defaultValue={article?.publishAt?.slice(0, 16)} /></label>
        </>}
      </div>
      <label>Summary<textarea name="description" defaultValue={article?.description} required maxLength={500} rows={3} /></label>
      <BlocksEditor key={section + ':' + (article?.slug ?? 'new') + ':' + version} blocks={article?.blocks ?? []} tracks={tracks} />
      <button className="studio-primary">Save article</button>
    </form>
    {article && <form action={deleteArticle} className="studio-delete">
      <input type="hidden" name="slug" value={article.slug} />
      <input type="hidden" name="section" value={article.section} />
      <input type="hidden" name="version" value={version} />
      <button className="studio-secondary studio-danger">Delete article</button>
    </form>}
  </section>;
}

function Editorial({ content, tab, selection, user }: {
  content: Content; tab: Article['section']; selection?: string; user: StudioUser;
}) {
  const articles = content.articles.filter(article => article.section === tab &&
    (user.role !== 'journalist' || (article.author === user.username && article.status === 'draft')));
  const selected = articles.find(article => article.slug === selection);
  const now = new Date().toISOString();
  return <>
    <section className="studio-panel">
      <div className="studio-spread"><h2>Articles</h2>
        <Link className="studio-secondary" href={'/studio?tab=' + tab + '&article=new'}>New article</Link>
      </div>
      {articles.length ? <ul className="studio-list">
        {articles.map(article => <li key={article.slug}>
          <Link href={'/studio?tab=' + tab + '&article=' + encodeURIComponent(article.slug)}>{article.title}</Link>
          <span>{article.status === 'draft' ? 'Draft' : article.publishAt && article.publishAt > now ? 'Scheduled' : 'Published'}</span>
        </li>)}
      </ul> : <p>No articles.</p>}
    </section>
    {(selection === 'new' || selected) && <ArticleForm article={selected} tracks={content.tracks} section={tab} user={user} />}
  </>;
}

function Accounts({ current, users }: { current: StudioUser; users: StudioUser[] }) {
  return <section className="studio-panel">
    <h2>Accounts and roles</h2>
    <ul className="studio-list">
      <li><span>{studioConfig()?.username} · Initial account</span><span>{roles.admin}</span></li>
      {users.map(user => <li key={user.username}>
        <span>{user.username}</span><span>{roles[user.role]}</span>
        {current.username !== user.username && <form action={deleteUser}>
          <input name="username" type="hidden" value={user.username} />
          <button className="studio-secondary studio-danger" aria-label={'Delete ' + user.username}>Delete</button>
        </form>}
      </li>)}
    </ul>
    <form action={saveUser} className="studio-form studio-account-form">
      <h3>Create or update an account</h3>
      <div className="studio-fields">
        <label>Username<input name="username" required maxLength={100} autoComplete="off" /></label>
        <label>Password<input name="password" type="password" required minLength={12} maxLength={200} autoComplete="new-password" /></label>
        <label>Role<select name="role" defaultValue="journalist">
          {Object.entries(roles).map(([role, label]) => <option value={role} key={role}>{label}</option>)}
        </select></label>
      </div>
      <button className="studio-primary">Save account</button>
    </form>
  </section>;
}

export default async function StudioPage({ searchParams }: {
  searchParams: Promise<{ tab?: string; article?: string; saved?: string; error?: string }>;
}) {
  if (!await mayAccessStudio()) notFound();
  const query = await searchParams;
  const { user, tabs, tab, content, users } = await withStudioDatabase(async () => {
    const user = await getStudioUser();
    const tabs = navigation.filter(tab => tab.roles.some(role => role === user?.role));
    const tab = tabs.find(item => item.id === query.tab) ?? tabs[0];
    const content = user && tab?.id !== 'users' ? readStudioContent() : undefined;
    return { user, tabs, tab, content, users: tab?.id === 'users' ? listStudioUsers() : [] };
  });

  return <div className="studio">
    <header className="studio-header">
      <Link href="/">Back to live radio</Link>
      <div className="masthead-actions">
        {user && <form action={logout}><button className="studio-secondary">Sign out</button></form>}
        <ThemeSwitch />
      </div>
    </header>
    {!user ? <Login error={query.error} /> : <main className="studio-main">
      <div className="studio-spread">
        <h1>Studio</h1><p>{user.username} · {roles[user.role]}</p>
      </div>
      <nav className="studio-nav" aria-label="Studio sections">
        {tabs.map(item => <Link key={item.id} href={'/studio?tab=' + item.id}
          aria-current={tab?.id === item.id ? 'page' : undefined}>{item.label}</Link>)}
      </nav>
      <Feedback saved={query.saved} error={query.error} />
      {content && tab?.id === 'radio' && <RadioStudio content={content} />}
      {content && (tab?.id === 'press' || tab?.id === 'magazine') &&
        <Editorial content={content} tab={tab.id} selection={query.article} user={user} />}
      {content && tab?.id === 'library' && <section className="studio-panel">
        <h2>Music library</h2>
        <TrackForm />
        {content.tracks.map(track => <TrackForm track={track} key={track.id} />)}
      </section>}
      {tab?.id === 'users' && <Accounts current={user} users={users} />}
    </main>}
  </div>;
}
