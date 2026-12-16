import { useEffect, useRef } from 'react'
import { api } from '../../lib/api/endpoints'

/** At most one position update per this long while online (plus one right away on going online). */
export const LOCATION_MIN_INTERVAL_MS = 30_000

/**
 * While the driver is online, sends the device position to `PUT /driver/location` (Flask ranks
 * riders by a fresh location). Without geolocation, or when it is denied, nothing is sent and
 * nothing is shown. The watch stops when the driver goes offline or the screen unmounts.
 */
export function useDriverLocation(online: boolean): void {
  const lastSent = useRef(0)

  useEffect(() => {
    const geolocation = typeof navigator === 'undefined' ? undefined : navigator.geolocation
    if (!online || !geolocation) return undefined
    lastSent.current = 0
    const watchId = geolocation.watchPosition(
      (position) => {
        const now = Date.now()
        if (now - lastSent.current < LOCATION_MIN_INTERVAL_MS) return
        lastSent.current = now
        // Best effort: a failed update must never disturb the driver.
        void api
          .setDriverLocation(position.coords.latitude, position.coords.longitude)
          .catch(() => undefined)
      },
      () => undefined,
      { enableHighAccuracy: false, maximumAge: 15_000 },
    )
    return () => geolocation.clearWatch(watchId)
  }, [online])
}
