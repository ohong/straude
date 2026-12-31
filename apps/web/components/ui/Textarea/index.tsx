import { forwardRef, type TextareaHTMLAttributes } from "react";
import { cn } from "@/lib/utils/cn";
import { fieldProps, type FieldState } from "../field";

interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement>, FieldState {
  variant?: "default" | "code";
}

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(
  ({ error, errorId, variant, className, ...props }, ref) => (
    <textarea
      ref={ref}
      {...fieldProps({
        error,
        errorId,
        variant,
        className: cn("min-h-(--textarea-min-height) resize-y", className),
      })}
      {...props}
    />
  ),
);

Textarea.displayName = "Textarea";
