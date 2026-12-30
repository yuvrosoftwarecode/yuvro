import React from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { questionBankService } from "@/services/questionBankService";
import { labTaskAIService } from "@/services/labTaskAIService";
import { toast } from "sonner";
import { WizardProvider } from "./wizard/WizardContext";
import { WizardShell } from "./wizard/WizardShell";
import { WizardState } from "./wizard/types";
import { buildLabQuestionPayload } from "./wizard/utils/payloadBuilder";

export interface QuestionBuilderProps {
  initialCategory?: "LAB" | "SYSTEM_DESIGN" | "KNOWLEDGE";
  category?: "LAB" | "SYSTEM_DESIGN" | "KNOWLEDGE";
  onCategoryChange?: (category: "LAB" | "SYSTEM_DESIGN" | "KNOWLEDGE") => void;
  step?: number;
  onStepChange?: (step: number) => void;
  editingId?: string | null;
  initialData?: any;
  courses?: { id: string; name: string }[];
  onClose: () => void;
  onSuccess: (message: string) => void;
}

export function QuestionBuilder({
  initialCategory = "LAB",
  category = "LAB",
  onCategoryChange,
  step,
  onStepChange,
  editingId,
  initialData,
  onClose,
  onSuccess,
}: QuestionBuilderProps) {
  const queryClient = useQueryClient();

  // Lab Mutations
  const createLabMutation = useMutation({
    mutationFn: (data: any) => questionBankService.createLabQuestion(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["labQuestions"] });
      onSuccess("Engineering lab question created successfully");
      onClose();
    },
    onError: (err: any) => {
      const msg = err?.response?.data?.detail || err?.response?.data?.message || err?.message || "Failed to create lab question";
      toast.error(typeof msg === "string" ? msg : JSON.stringify(msg));
    },
  });

  const updateLabMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: any }) =>
      questionBankService.updateLabQuestion(id, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["labQuestions"] });
      onSuccess("Engineering lab question updated successfully");
      onClose();
    },
    onError: (err: any) => {
      const msg = err?.response?.data?.detail || err?.response?.data?.message || err?.message || "Failed to update lab question";
      toast.error(typeof msg === "string" ? msg : JSON.stringify(msg));
    },
  });

  // System Design Mutations
  const createSystemDesignMutation = useMutation({
    mutationFn: (data: any) => questionBankService.createSystemDesignQuestion(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["systemDesignQuestions"] });
      onSuccess("System design challenge created successfully");
      onClose();
    },
    onError: (err: any) => {
      toast.error(err?.message || "Failed to create system design challenge");
    },
  });

  const updateSystemDesignMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: any }) =>
      questionBankService.updateSystemDesignQuestion(id, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["systemDesignQuestions"] });
      onSuccess("System design challenge updated successfully");
      onClose();
    },
    onError: (err: any) => {
      toast.error(err?.message || "Failed to update system design challenge");
    },
  });

  // Knowledge Assessment Mutations
  const createKnowledgeMutation = useMutation({
    mutationFn: (data: any) => questionBankService.createKnowledgeQuestion(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["knowledgeQuestions"] });
      onSuccess("Knowledge assessment created successfully");
      onClose();
    },
    onError: (err: any) => {
      toast.error(err?.message || "Failed to create knowledge question");
    },
  });

  const updateKnowledgeMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: any }) =>
      questionBankService.updateKnowledgeQuestion(id, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["knowledgeQuestions"] });
      onSuccess("Knowledge assessment updated successfully");
      onClose();
    },
    onError: (err: any) => {
      toast.error(err?.message || "Failed to update knowledge question");
    },
  });

  const isPublishing =
    createLabMutation.isPending ||
    updateLabMutation.isPending ||
    createSystemDesignMutation.isPending ||
    updateSystemDesignMutation.isPending ||
    createKnowledgeMutation.isPending ||
    updateKnowledgeMutation.isPending;

  // Publish handler transforming WizardState to API payload
  const handlePublish = async (state: WizardState) => {
    if (state.type === "LAB" || (state.type as any) === "lab") {
      const repoRef = state.f.url || state.f.repo;
      // If repo is configured and rules exist, ensure starter code & scoring rules are pushed to GitHub
      if (repoRef && state.sc.rules?.files && Object.keys(state.sc.rules.files).length > 0 && !state.sc.pushed) {
        try {
          const filesToPush: Record<string, string> = {
            ...(state.scan.keyFiles || {}),
            ...state.sc.rules.files,
          };
          await labTaskAIService.pushScoringRules({
            repo_identifier: repoRef,
            branch: state.f.branch || "main",
            files: filesToPush,
            installation_id: state.f.github_installation_id || state.f.github_app_installation || undefined,
            commit_message: "feat(eval): add starter codebase and yuvro scoring rules for automated grading",
          });
        } catch (pushErr: any) {
          console.warn("Could not push starter code and scoring rules during publish:", pushErr);
        }
      }

      const payload = buildLabQuestionPayload(state);
      const targetId = state.dbQuestionId || editingId;
      if (targetId) {
        updateLabMutation.mutate({ id: targetId, data: payload });
      } else {
        createLabMutation.mutate(payload);
      }
    } else if (state.type === "SYSTEM_DESIGN" || (state.type as any) === "design") {
      const payload = {
        title: state.f.title,
        description: state.f.desc,
        difficulty: (state.f.difficulty || "Easy").toUpperCase(),
        domain: "BACKEND",
        marks: Number(state.f.marks) || 30,
        duration_minutes: Number(state.f.dur) || 45,
        categories:
          Array.isArray(state.f.categories) && state.f.categories.length > 0
            ? state.f.categories
            : ["contest", "evaluation"],
        system_slug: state.f.title.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
        scenario_type: "Distributed System",
        tasks: state.t.tasks.map((t, idx) => ({
          id: t.id || `t${idx + 1}`,
          title: t.title,
          description: t.desc || "",
          marks: Number(t.marks) || 10,
        })),
        constraints: [],
      };

      if (editingId) {
        updateSystemDesignMutation.mutate({ id: editingId, data: payload });
      } else {
        createSystemDesignMutation.mutate(payload);
      }
    } else {
      // KNOWLEDGE
      const payload = {
        title: state.f.title,
        content: state.f.desc,
        difficulty: (state.f.difficulty || "Easy").toUpperCase(),
        marks: Number(state.f.marks) || 10,
        duration_minutes: Number(state.f.dur) || 20,
        categories:
          Array.isArray(state.f.categories) && state.f.categories.length > 0
            ? state.f.categories
            : ["contest", "evaluation"],
        type: "MULTIPLE_CHOICE",
        topic: "General",
        options: [],
      };

      if (editingId) {
        updateKnowledgeMutation.mutate({ id: editingId, data: payload });
      } else {
        createKnowledgeMutation.mutate(payload);
      }
    }
  };

  return (
    <WizardProvider
      initialCategory={category || initialCategory || "LAB"}
      onCategoryChange={onCategoryChange}
      editingId={editingId}
      initialData={initialData}
      initialStep={step}
      onStepChange={onStepChange}
    >
      <WizardShell
        onCancel={onClose}
        onPublish={handlePublish}
        isPublishing={isPublishing}
      />
    </WizardProvider>
  );
}
