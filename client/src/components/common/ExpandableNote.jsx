'use client';

import React, { useState } from 'react';

export default function ExpandableNote({
  text = '',
  maxChars = 95,
  className = 'notes-bubble',
  style = {}
}) {
  const [isExpanded, setIsExpanded] = useState(false);

  if (!text || text === '—' || text === '-') {
    return <span className="dash-text">—</span>;
  }

  const trimmed = text.trim();
  if (trimmed.length <= maxChars) {
    return (
      <div className={className} style={style} title={trimmed}>
        "{trimmed}"
      </div>
    );
  }

  const displayText = isExpanded ? trimmed : `${trimmed.slice(0, maxChars).trim()}...`;

  return (
    <div
      className={`${className} ${isExpanded ? 'is-expanded' : 'is-collapsed'}`}
      style={style}
      title={isExpanded ? undefined : trimmed}
    >
      "{displayText}"
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setIsExpanded(!isExpanded);
        }}
        className="note-toggle-btn"
        title={isExpanded ? 'Collapse note' : 'Read full note'}
      >
        {isExpanded ? 'Hide ▴' : 'Show More ▾'}
      </button>
    </div>
  );
}
