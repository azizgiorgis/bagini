export class AddressSuggestionGate {
  private generation = 0;
  private open = false;

  begin(): number {
    this.open = true;
    this.generation += 1;
    return this.generation;
  }

  invalidate(): void {
    this.generation += 1;
  }

  close(): number {
    this.open = false;
    this.generation += 1;
    return this.generation;
  }

  accepts(generation: number): boolean {
    return this.open && generation === this.generation;
  }

  isOpen(): boolean {
    return this.open;
  }

  currentGeneration(): number {
    return this.generation;
  }
}
