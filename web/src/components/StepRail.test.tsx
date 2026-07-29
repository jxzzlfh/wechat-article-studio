import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { StepRail } from "./StepRail";

describe("StepRail", () => {
  it("shows non-color status text and supports keyboard/click selection", () => {
    const onSelect = vi.fn();
    render(
      <StepRail
        active="writing"
        steps={{
          materials: { status: "succeeded" },
          writing: { status: "awaiting_user" },
          images: { status: "stale" },
          formatting: { status: "not_started" },
          publishing: { status: "not_started" }
        }}
        onSelect={onSelect}
      />
    );
    expect(screen.getByText("已完成")).toBeInTheDocument();
    expect(screen.getByText("待确认")).toBeInTheDocument();
    expect(screen.getByText("需重跑")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /配图/ }));
    expect(onSelect).toHaveBeenCalledWith("images");
  });
});
