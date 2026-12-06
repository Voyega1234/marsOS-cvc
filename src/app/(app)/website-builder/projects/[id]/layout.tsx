import ProjectFlowFrame from "@/components/website-builder/ProjectFlowFrame";

// Wraps every screen of one project with the seven-stage stepper and the back / next bar.
// The access check lives in the module layout and in each page.
export default function ProjectLayout({ children, params }: { children: React.ReactNode; params: { id: string } }) {
  return <ProjectFlowFrame projectId={params.id}>{children}</ProjectFlowFrame>;
}
