import test from "node:test";
import assert from "node:assert/strict";
import {unlinkIdeaReferences} from "../src/relations.js";

test("removes the idea from project links and task links",()=>{
  const projects=[
    {id:"p1",ideaIds:["i1","i2"],updatedAt:1},
    {id:"p2",ideaIds:["i2"],updatedAt:1},
    {id:"p3",ideaIds:[],updatedAt:1}
  ];
  const tasks=[
    {id:"t1",ideaId:"i1",updatedAt:1},
    {id:"t2",ideaId:"i2",updatedAt:1},
    {id:"t3",ideaId:"",updatedAt:1}
  ];
  const result=unlinkIdeaReferences(projects,tasks,"i1",99);
  assert.deepEqual(result.projects[0],{id:"p1",ideaIds:["i2"],updatedAt:99});
  assert.deepEqual(result.projects[1],projects[1]);
  assert.deepEqual(result.tasks[0],{id:"t1",ideaId:"",updatedAt:99});
  assert.deepEqual(result.tasks[1],tasks[1]);
  assert.deepEqual(result.tasks[2],tasks[2]);
});

test("does not mutate the input records",()=>{
  const projects=[{id:"p",ideaIds:["i"],updatedAt:1}],tasks=[{id:"t",ideaId:"i",updatedAt:1}];
  unlinkIdeaReferences(projects,tasks,"i",2);
  assert.deepEqual(projects[0].ideaIds,["i"]);
  assert.equal(tasks[0].ideaId,"i");
});
