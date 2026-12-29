import * as React from "react"

import { cn } from "@/lib/utils"

const Input = React.forwardRef<HTMLInputElement, React.ComponentProps<"input">>(
  ({ className, type, onClick, ...props }, ref) => {
    // Date/time fields: clicking anywhere in the box opens the picker, not only the tiny browser icon.
    const pickerType = type === "date" || type === "time" || type === "datetime-local" || type === "month"
    const handleClick = (e: React.MouseEvent<HTMLInputElement>) => {
      onClick?.(e)
      if (!pickerType || e.defaultPrevented || e.currentTarget.disabled || e.currentTarget.readOnly) return
      try {
        e.currentTarget.showPicker?.()
      } catch {
        // showPicker can throw in older browsers: the native control still works.
      }
    }
    return (
      <input
        type={type}
        onClick={handleClick}
        className={cn(
          "flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-base ring-offset-background file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 md:text-sm",
          pickerType && "cursor-pointer",
          className
        )}
        ref={ref}
        {...props}
      />
    )
  }
)
Input.displayName = "Input"

export { Input }
