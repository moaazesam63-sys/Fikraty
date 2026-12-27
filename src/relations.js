export function unlinkIdeaReferences(projects,tasks,ideaId,updatedAt=Date.now()){
  return {
    projects:projects.map(project=>project.ideaIds?.includes(ideaId)
      ? {...project,ideaIds:project.ideaIds.filter(id=>id!==ideaId),updatedAt}
      : project),
    tasks:tasks.map(task=>task.ideaId===ideaId
      ? {...task,ideaId:"",updatedAt}
      : task)
  };
}
