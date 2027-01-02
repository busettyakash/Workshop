import './Skeleton.css'

export function Skeleton({ width = '100%', height = 14, radius = 6, className = '', style }) {
  return (
    <span
      className={`ws-skeleton ${className}`.trim()}
      aria-hidden="true"
      style={{
        width,
        height,
        borderRadius: radius,
        ...style,
      }}
    />
  )
}

export function TableSkeleton({ rows = 6 }) {
  const rowKeys = Array.from({ length: rows }, (_, i) => `ws-skel-row-${i}`)
  return (
    <output className="ws-skeleton-page" aria-busy="true" aria-label="Loading content">
      <Skeleton width="220px" height={24} radius={8} />
      {rowKeys.map((rowKey) => (
        <div key={rowKey} className="ws-skeleton-row">
          <Skeleton height={16} />
          <Skeleton height={16} />
          <Skeleton height={16} />
          <Skeleton width="60%" height={16} />
        </div>
      ))}
    </output>
  )
}
