import { describe, it, expect, vi, beforeEach } from 'vitest';

// We mock the Map and the actor directly to test the socket logic
const mockActor = {
  send: vi.fn(),
};

const activeRuns = new Map([
  ['run-123', mockActor]
]);

// Extracting the pure logic of the socket handler from server.ts
function handleRollbackToStep(data: { runId: string, stepId: string }) {
  const { runId, stepId } = data;
  if (!runId || !stepId) return;
  const actor = activeRuns.get(runId);
  if (actor) {
    actor.send({ type: 'ROLLBACK_TO_STEP', stepId } as any);
  }
}

describe('Phase 6: Socket Events', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('ROLLBACK_TO_STEP socket handler', () => {
    it('should send ROLLBACK_TO_STEP event to the correct run actor', () => {
      handleRollbackToStep({ runId: 'run-123', stepId: 'step-456' });
      
      expect(mockActor.send).toHaveBeenCalledWith({
        type: 'ROLLBACK_TO_STEP',
        stepId: 'step-456'
      });
    });

    it('should do nothing if runId is missing', () => {
      handleRollbackToStep({ runId: '', stepId: 'step-456' });
      expect(mockActor.send).not.toHaveBeenCalled();
    });

    it('should do nothing if stepId is missing', () => {
      handleRollbackToStep({ runId: 'run-123', stepId: '' });
      expect(mockActor.send).not.toHaveBeenCalled();
    });

    it('should do nothing if actor for runId is not found', () => {
      handleRollbackToStep({ runId: 'run-unknown', stepId: 'step-456' });
      expect(mockActor.send).not.toHaveBeenCalled();
    });
  });
});
