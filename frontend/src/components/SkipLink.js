import React from 'react';

/**
 * The first thing Tab reaches: past the header, to the page itself (#main).
 * Focus only, since the address after # holds the board filters.
 */
function SkipLink() {
  const skip = (e) => {
    e.preventDefault();
    document.getElementById('main')?.focus();
  };
  return <a className="skip-link" href="#main" onClick={skip}>Skip to main content</a>;
}

export default SkipLink;
