import React, { useCallback, useEffect, useState } from 'react';

/** A link's title, or what it points at when it has none. */
export function linkName({ url, title }, here = window.location.hostname) {
  if (title) return title;
  const { hostname, pathname } = new URL(url);
  const sibling = (app) => hostname === app + here.slice(here.indexOf('.'));
  if (sibling('pages')) return 'Pages document';
  if (sibling('space') && pathname.startsWith('/threads/')) return 'Space thread';
  return hostname;
}

/** Links from a card to threads, documents or any web address. */
function CardLinks({ cardId, canWrite, apiCall, onChanged }) {
  const [links, setLinks] = useState([]);
  const [failed, setFailed] = useState(false);
  const [adding, setAdding] = useState(false);
  const [url, setUrl] = useState('');
  const [title, setTitle] = useState('');
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);
  const base = '/cards/' + cardId + '/links';

  const load = useCallback(async () => {
    try {
      const response = await apiCall(base);
      setFailed(!response.ok);
      if (response.ok) setLinks(await response.json());
    } catch (err) {
      console.error('Error loading links:', err);
      setFailed(true);
    }
  }, [apiCall, base]);

  useEffect(() => { load(); }, [load]);

  const add = async (e) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const response = await apiCall(base, { method: 'POST', body: JSON.stringify({ url: url.trim(), title: title.trim() }) });
      const body = await response.json().catch(() => ({}));
      if (response.ok) {
        setLinks(prev => [...prev.filter(l => l.id !== body.id), body]);
        setUrl('');
        setTitle('');
        setAdding(false);
        onChanged();
      } else setError(body.error || 'The link could not be added.');
    } catch (err) {
      console.error('Error adding link:', err);
      setError("Can't reach Tasks right now. Try again in a moment.");
    } finally {
      setSaving(false);
    }
  };

  const remove = async (link) => {
    setError(null);
    try {
      const response = await apiCall(base + '/' + link.id, { method: 'DELETE' });
      if (response.ok || response.status === 404) {
        setLinks(prev => prev.filter(l => l.id !== link.id));
        onChanged();
        return;
      }
    } catch (err) {
      console.error('Error removing link:', err);
    }
    setError('The link could not be removed.');
  };

  return (
    <div className="board-card-checklist">
      <h4>Links</h4>
      {failed && <p className="card-links-note">Links could not be loaded.</p>}
      <ul className="checklist-items">
        {links.map(link => (
          <li key={link.id} className="checklist-item">
            <a className="card-link" href={link.url} target="_blank" rel="noopener noreferrer" title={link.url}>
              {linkName(link)}
            </a>
            {canWrite && (
              <button type="button" className="checklist-item-delete" aria-label={'Remove link ' + linkName(link)} onClick={() => remove(link)}>
                x
              </button>
            )}
          </li>
        ))}
      </ul>
      {error && <p className="card-links-note card-links-error" role="alert">{error}</p>}
      {canWrite && !adding && (
        <button type="button" className="btn btn-secondary btn-small" onClick={() => setAdding(true)}>+ Add link</button>
      )}
      {canWrite && adding && (
        <form className="card-link-form" onSubmit={add}>
          <input type="text" inputMode="url" aria-label="Web address" placeholder="https://..." value={url} onChange={e => setUrl(e.target.value)} autoFocus />
          <input type="text" aria-label="Title (optional)" placeholder="Title (optional)" maxLength={200} value={title} onChange={e => setTitle(e.target.value)} />
          <small>Everyone on this board will see the title and address.</small>
          <div className="board-add-card-actions">
            <button type="submit" className="btn btn-primary btn-small" disabled={saving || !url.trim()}>{saving ? 'Adding...' : 'Add'}</button>
            <button type="button" className="btn btn-secondary btn-small" onClick={() => { setAdding(false); setError(null); }}>Cancel</button>
          </div>
        </form>
      )}
    </div>
  );
}

export default CardLinks;
