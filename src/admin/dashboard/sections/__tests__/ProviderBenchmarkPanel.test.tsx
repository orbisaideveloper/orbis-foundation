import React from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, expect, it, vi, afterEach } from "vitest";
import { ProviderBenchmarkPanel } from "../ProviderBenchmarkPanel";
import { readAdminJson } from "../../../auth/adminFetch";

vi.mock("../../../auth/adminFetch", () => ({ readAdminJson: vi.fn() }));
const mockRead = vi.mocked(readAdminJson);
const status = {
  providers: [{ name: "Groq", model:"model", type:"cloud" }, { name:"Ollama",model:"model",type:"cloud" }],
  suites: [{ id:"maya-astrology-v1", title:"Maya synthetic", cases:[{id:"Q1",language:"bn",question:"Example?",expected:"Synthetic facts"}] }],
  cooldownUntil: 0,
  run: null,
};
afterEach(()=>vi.resetAllMocks());
describe("ProviderBenchmarkPanel", () =>{
  it("does not call the service until owner explicitly opens the test lab; allows separate provider selection", async ()=>{
    mockRead.mockResolvedValueOnce(status);
    mockRead.mockResolvedValueOnce({run:{id:"r",suiteId:"maya-astrology-v1",status:"COMPLETE",providers:[{name:"Groq",model:"model",type:"cloud",status:"COMPLETE",results:[{caseId:"Q1",durationMs:2000,validated:true,reply:"Synthetic answer"}]}]}});
    render(<ProviderBenchmarkPanel />);
    expect(mockRead).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button",{name:"Open AI Test Lab"}));
    const ollama=await screen.findByRole("checkbox",{name:/Ollama/});
    fireEvent.click(ollama);
    fireEvent.click(screen.getByRole("button",{name:"Run selected AI tests"}));
    await screen.findByText("Synthetic answer");
    expect(mockRead).toHaveBeenLastCalledWith("/api/admin/ai-test",expect.objectContaining({method:"POST",body:JSON.stringify({suiteId:"maya-astrology-v1",providers:["Groq"]})}));
    expect(screen.getByText(/1\/1 guard accepted/)).toBeInTheDocument();
  });
  it("keeps preview disabled and shows failure without retrying", async ()=>{
    const {unmount}=render(<ProviderBenchmarkPanel previewMode />);
    expect(screen.getByRole("button",{name:"Open AI Test Lab"})).toBeDisabled();
    expect(mockRead).not.toHaveBeenCalled();
    unmount();
    mockRead.mockRejectedValueOnce(new Error("403"));
    render(<ProviderBenchmarkPanel />);
    fireEvent.click(screen.getByRole("button",{name:"Open AI Test Lab"}));
    await waitFor(()=>expect(screen.getByRole("alert")).toHaveTextContent("Verified Foundation owner login"));
    expect(mockRead).toHaveBeenCalledTimes(1);
  });
});
