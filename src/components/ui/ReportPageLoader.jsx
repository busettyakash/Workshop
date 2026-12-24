import React from 'react'
import './ReportPageLoader.css'

/**
 * Minimalist isometric 3D bar-chart loading illustration for Reports pages.
 */
export default function ReportPageLoader({ label = 'Loading report...' }) {
  return (
    <div className="ws-report-loader" role="status" aria-live="polite" aria-label={label}>
      <svg
        className="ws-report-loader-svg"
        viewBox="0 0 220 190"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
      >
        {/* Bar 1 (Tallest) */}
        <g className="ws-report-loader-bar ws-report-loader-bar--1">
          <path
            d="M36 44 C36 39 39 35 44 32 L58 24 C62 22 66 22 70 24 L78 29 C82 31 84 35 84 40 L84 118 C84 123 81 127 77 129 L63 137 C59 139 54 139 50 137 L42 132 C38 130 36 126 36 121 Z"
            fill="#ffffff"
            stroke="#cbd5e1"
            strokeWidth="1.35"
            strokeLinejoin="round"
          />
          <path
            d="M38 38 L58 50 C62 52 67 52 71 50 L82 43 M62 53 L62 136"
            stroke="#e2e8f0"
            strokeWidth="1.15"
            strokeLinecap="round"
          />
          <rect
            x="41"
            y="50"
            width="16"
            height="72"
            rx="3.5"
            transform="skewY(28)"
            fill="#f8fafc"
            stroke="#e2e8f0"
            strokeWidth="1.1"
          />
        </g>

        {/* Bar 2 */}
        <g className="ws-report-loader-bar ws-report-loader-bar--2">
          <path
            d="M72 78 C72 73 75 69 80 66 L94 58 C98 56 102 56 106 58 L114 63 C118 65 120 69 120 74 L120 134 C120 139 117 143 113 145 L99 153 C95 155 90 155 86 153 L78 148 C74 146 72 142 72 137 Z"
            fill="#ffffff"
            stroke="#cbd5e1"
            strokeWidth="1.35"
            strokeLinejoin="round"
          />
          <path
            d="M74 72 L94 84 C98 86 103 86 107 84 L118 77 M98 87 L98 152"
            stroke="#e2e8f0"
            strokeWidth="1.15"
            strokeLinecap="round"
          />
          <rect
            x="77"
            y="64"
            width="16"
            height="54"
            rx="3.5"
            transform="skewY(28)"
            fill="#f8fafc"
            stroke="#e2e8f0"
            strokeWidth="1.1"
          />
        </g>

        {/* Bar 3 */}
        <g className="ws-report-loader-bar ws-report-loader-bar--3">
          <path
            d="M108 104 C108 99 111 95 116 92 L130 84 C134 82 138 82 142 84 L150 89 C154 91 156 95 156 100 L156 150 C156 155 153 159 149 161 L135 169 C131 171 126 171 122 169 L114 164 C110 162 108 158 108 153 Z"
            fill="#ffffff"
            stroke="#cbd5e1"
            strokeWidth="1.35"
            strokeLinejoin="round"
          />
          <path
            d="M110 98 L130 110 C134 112 139 112 143 110 L154 103 M134 113 L134 168"
            stroke="#e2e8f0"
            strokeWidth="1.15"
            strokeLinecap="round"
          />
          <rect
            x="113"
            y="71"
            width="16"
            height="42"
            rx="3.5"
            transform="skewY(28)"
            fill="#f8fafc"
            stroke="#e2e8f0"
            strokeWidth="1.1"
          />
        </g>

        {/* Bar 4 (Shortest) */}
        <g className="ws-report-loader-bar ws-report-loader-bar--4">
          <path
            d="M144 122 C144 117 147 113 152 110 L166 102 C170 100 174 100 178 102 L186 107 C190 109 192 113 192 118 L192 162 C192 167 189 171 185 173 L171 181 C167 183 162 183 158 181 L150 176 C146 174 144 170 144 165 Z"
            fill="#ffffff"
            stroke="#cbd5e1"
            strokeWidth="1.35"
            strokeLinejoin="round"
          />
          <path
            d="M146 116 L166 128 C170 130 175 130 179 128 L190 121 M170 131 L170 180"
            stroke="#e2e8f0"
            strokeWidth="1.15"
            strokeLinecap="round"
          />
          <rect
            x="149"
            y="70"
            width="16"
            height="34"
            rx="3.5"
            transform="skewY(28)"
            fill="#f8fafc"
            stroke="#e2e8f0"
            strokeWidth="1.1"
          />
        </g>
      </svg>
    </div>
  )
}
