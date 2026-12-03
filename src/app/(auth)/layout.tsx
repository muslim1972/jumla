export default function AuthLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <div className="flex flex-col flex-1 w-full items-center justify-start px-3 pt-2 pb-4 sm:px-4 sm:pt-3 sm:pb-6">
      <div className="w-full max-w-md flex flex-col items-center">
        {children}
      </div>
    </div>
  )
}
