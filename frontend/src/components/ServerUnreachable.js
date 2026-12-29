import React from 'react';

/** The Tasks server did not answer. Never shown for an empty list or a sign-in problem. */
function ServerUnreachable({ onRetry }) {
  return (
    <div className="empty-state" role="alert">
      <h3>Can't reach Tasks right now</h3>
      <p>You are still signed in and nothing has been lost. Check your connection, or try again in a moment.</p>
      <button type="button" className="btn btn-primary" onClick={onRetry}>
        Try again
      </button>
    </div>
  );
}

export default ServerUnreachable;
