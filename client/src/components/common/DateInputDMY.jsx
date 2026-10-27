'use client';

import React, { useRef } from 'react';
import { Calendar } from 'lucide-react';
import { formatDateDMY } from '../../utils/dateUtils';

export default function DateInputDMY({
  value = '',
  onChange = () => {},
  min,
  max,
  required = false,
  disabled = false,
  id,
  name,
  className = 'mfu-input',
  placeholder = 'DD-MM-YYYY',
  style = {}
}) {
  const hiddenInputRef = useRef(null);

  const displayStr = value && value !== '—' ? formatDateDMY(value) : '';

  const handleContainerClick = () => {
    if (disabled) return;
    if (hiddenInputRef.current) {
      if (typeof hiddenInputRef.current.showPicker === 'function') {
        try {
          hiddenInputRef.current.showPicker();
        } catch {
          hiddenInputRef.current.focus();
        }
      } else {
        hiddenInputRef.current.focus();
      }
    }
  };

  return (
    <div
      onClick={handleContainerClick}
      className={`dmy-date-picker-wrap ${className}`}
      style={{
        position: 'relative',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        cursor: disabled ? 'not-allowed' : 'pointer',
        userSelect: 'none',
        ...style
      }}
    >
      <span
        style={{
          color: displayStr ? 'inherit' : '#94A3B8',
          fontWeight: 600,
          fontSize: '0.86rem',
          letterSpacing: '0.2px'
        }}
      >
        {displayStr || placeholder}
      </span>

      <Calendar size={15} style={{ color: '#64748B', flexShrink: 0, pointerEvents: 'none' }} />

      <input
        ref={hiddenInputRef}
        type="date"
        id={id}
        name={name}
        value={value && value !== '—' ? value : ''}
        min={min}
        max={max}
        required={required}
        disabled={disabled}
        onChange={onChange}
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          width: '100%',
          height: '100%',
          opacity: 0,
          cursor: disabled ? 'not-allowed' : 'pointer',
          border: 'none',
          padding: 0,
          margin: 0
        }}
        tabIndex={-1}
        aria-hidden="true"
      />
    </div>
  );
}
