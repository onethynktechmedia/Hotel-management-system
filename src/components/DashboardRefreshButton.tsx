'use client'

import { useRef, useState } from 'react'
import { RefreshCw } from 'lucide-react'

interface DashboardRefreshButtonProps {
  onRefresh: () => Promise<unknown> | unknown
  className?: string
}

export default function DashboardRefreshButton({ onRefresh, className = '' }: DashboardRefreshButtonProps) {
  const [isRefreshing, setIsRefreshing] = useState(false)
  const refreshInProgress = useRef(false)

  const handleRefresh = async () => {
    if (refreshInProgress.current) return

    refreshInProgress.current = true
    setIsRefreshing(true)
    try {
      await onRefresh()
    } catch (error) {
      console.error('Dashboard refresh failed:', error)
    } finally {
      refreshInProgress.current = false
      setIsRefreshing(false)
    }
  }

  return (
    <button
      type="button"
      onClick={handleRefresh}
      disabled={isRefreshing}
      aria-label="Refresh dashboard data"
      title={isRefreshing ? 'Refreshing...' : 'Refresh dashboard data'}
      className={`disabled:cursor-wait disabled:opacity-70 ${className}`}
    >
      <RefreshCw className={`w-5 h-5 transition-transform ${isRefreshing ? 'animate-spin' : ''}`} />
    </button>
  )
}
