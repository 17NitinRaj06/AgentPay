import { LoadingState } from './states'

export function ScreenFallback() {
  return (
    <div className="mx-auto w-full max-w-[1200px] px-6 py-8">
      <LoadingState label="Loading screen" />
    </div>
  )
}
