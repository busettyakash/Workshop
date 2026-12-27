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
  return (
    <div className="ws-skeleton-page" role="status" aria-busy="true" aria-label="Loading content">
      <Skeleton width="220px" height={24} radius={8} />
      {Array.from({ length: rows }).map((_, idx) => (
        <div key={idx} className="ws-skeleton-row">
          <Skeleton height={16} />
          <Skeleton height={16} />
          <Skeleton height={16} />
          <Skeleton width="60%" height={16} />
        </div>
      ))}
    </div>
  )
}
